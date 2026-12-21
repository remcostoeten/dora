import type { RowWriteQueue } from '@studio/core/data-provider/row-write-queue'
import {
	getDatabaseKey,
	groupByRow,
	paintRows,
	type RowCell
} from '@studio/shared/utils/row-identity'
import type { TableData } from '../types'
import { removeRowsByPrimaryKey } from './studio-data'

export type TableWrites = {
	rows: RowWriteQueue
	/** Goes up with every write the database accepted, so a load can tell its rows may be older. */
	committed: number
}

type RemovedRow = { row: Record<string, unknown>; index: number }

const tables = new Map<string, TableWrites>()

/**
 * @name getTableWrites
 * @description Returns the writes on their way to one table. They outlive the grid that started them, so leaving a table neither drops nor misplaces them.
 * @example
 * const writes = getTableWrites(connectionId, 'public.users')
 */
export function getTableWrites(connectionId: string, tableName: string): TableWrites {
	const key = `${connectionId}::${tableName}`
	const writes = tables.get(key) ?? { rows: new Map(), committed: 0 }
	tables.set(key, writes)
	return writes
}

/**
 * @name settleTableWrites
 * @description Waits until the writes on their way to a table are saved or rolled back.
 * @example
 * await settleTableWrites(connectionId, 'public.users')
 */
export async function settleTableWrites(connectionId: string, tableName: string): Promise<void> {
	const { rows } = getTableWrites(connectionId, tableName)
	const pending = Array.from(rows.values()).flatMap((row) => row.tail ?? [])
	if (pending.length === 0) return
	await Promise.all(pending)
	// The handler of a write records its undo right after its turn ends.
	await new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * @name overlayTableWrites
 * @description Shows the writes that are still on their way over rows that were just loaded: the latest value of each edited cell, without the rows being deleted.
 * @example
 * const shown = overlayTableWrites(writes, 'id', result.data)
 */
export function overlayTableWrites(
	writes: TableWrites,
	primaryKeyColumn: string,
	tableData: TableData
): TableData {
	if (writes.rows.size === 0) return tableData
	const cells: RowCell[] = []
	const deletedKeys: unknown[] = []
	for (const row of writes.rows.values()) {
		if (row.deletes > 0) deletedKeys.push(row.key)
		for (const [column, cell] of row.cells) {
			const latest = cell.waiting[cell.waiting.length - 1]
			if (latest) cells.push({ key: row.key, column, value: latest.value })
		}
	}
	const kept = removeRowsByPrimaryKey(tableData, primaryKeyColumn, deletedKeys)
	const rows = paintRows(kept.rows, primaryKeyColumn, groupByRow(cells))
	return rows === kept.rows ? kept : { ...kept, rows }
}

/**
 * @name confirmLoadedRows
 * @description Takes freshly loaded values as what the database holds, so an edit that fails later goes back to them.
 * @example
 * confirmLoadedRows(writes, 'id', result.data.rows)
 */
export function confirmLoadedRows(
	writes: TableWrites,
	primaryKeyColumn: string,
	rows: Record<string, unknown>[]
): void {
	if (writes.rows.size === 0) return
	for (const row of rows) {
		const queued = writes.rows.get(row[primaryKeyColumn])
		if (!queued) continue
		for (const [column, cell] of queued.cells) cell.confirmed = row[column]
	}
}

/**
 * @name restoreRows
 * @description Puts rows back where they were before a delete that failed. Rows the table already shows are skipped.
 * @example
 * restoreRows(tableData, 'id', [{ row, index: 3 }])
 */
export function restoreRows(
	tableData: TableData,
	primaryKeyColumn: string,
	removed: RemovedRow[]
): TableData {
	const shownKeys = new Set(tableData.rows.map((row) => getDatabaseKey(row, primaryKeyColumn)))
	const missing = removed
		.filter(({ row }) => !shownKeys.has(getDatabaseKey(row, primaryKeyColumn)))
		.sort((a, b) => a.index - b.index)
	if (missing.length === 0) return tableData

	const rows: Record<string, unknown>[] = []
	let next = 0
	for (const row of tableData.rows) {
		while (next < missing.length && missing[next].index <= rows.length) {
			rows.push(missing[next].row)
			next += 1
		}
		rows.push(row)
	}
	for (const { row } of missing.slice(next)) rows.push(row)
	return { ...tableData, rows, totalCount: tableData.totalCount + missing.length }
}
