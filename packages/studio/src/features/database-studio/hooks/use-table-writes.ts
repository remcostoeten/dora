import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react'
import {
	queueCellWrites,
	queueRowDeletes,
	type CellWriteOutcome,
	type ReadyCell,
	type RowDeleteOutcome
} from '@studio/core/data-provider/row-write-queue'
import {
	confirmRow,
	getDatabaseKey,
	groupByRow,
	paintRows,
	rekeyRows,
	type RowCell
} from '@studio/shared/utils/row-identity'
import type { TableData } from '../types'
import { appendRows, removeRowsByPrimaryKey } from '../utils/studio-data'
import { getTableWrites, restoreRows } from '../utils/table-writes'

type Row = Record<string, unknown>

type Args = {
	activeConnectionId?: string
	tableRefName: string | null
	/** Identifies the page, sort and filters on screen. */
	viewSignature?: string
	setTableData: Dispatch<SetStateAction<TableData | null>>
	loadTableData: () => void
}

type CellsRequest = {
	primaryKeyColumn: string
	cells: ReadyCell[]
	/** Leaves out the cells that show something newer than this request. */
	selectPaint?: (cells: RowCell[]) => RowCell[]
	send: (cells: ReadyCell[]) => Promise<PromiseSettledResult<unknown>[]>
}

type DeleteRequest<Result> = {
	primaryKeyColumn: string
	/** The rows in the order the grid shows them. */
	shownRows: Row[]
	rows: Row[]
	send: (keys: unknown[]) => Promise<Result>
}

export type OpenTable = ReturnType<ReturnType<typeof useTableWrites>['openTable']>

/**
 * @name useTableWrites
 * @description Gives write handlers a hold on the table they started from. Paints and rollbacks go to that table by database key, whatever the user opens in the meantime, and a reload loads the view that is on screen by then.
 *
 * @example
 * const { openTable } = useTableWrites({ activeConnectionId, tableRefName, setTableData, loadTableData })
 * const table = openTable(activeConnectionId, tableRefName)
 * const [outcome] = await table.saveCells({ primaryKeyColumn: 'id', cells, send })
 */
export function useTableWrites(args: Args) {
	const latestRef = useRef(args)
	latestRef.current = args

	const openTable = useCallback(function openTable(connectionId: string, tableName: string) {
		const writes = getTableWrites(connectionId, tableName)
		const { setTableData } = latestRef.current

		function isShown() {
			const { activeConnectionId, tableRefName } = latestRef.current
			return activeConnectionId === connectionId && tableRefName === tableName
		}

		function reload() {
			if (isShown()) latestRef.current.loadTableData()
		}

		function updateRows(update: (rows: Row[]) => Row[]) {
			setTableData((shown) => {
				if (!shown) return shown
				const rows = update(shown.rows)
				return rows === shown.rows ? shown : { ...shown, rows }
			})
		}

		function paintCells(primaryKeyColumn: string, cells: RowCell[]) {
			const patches = groupByRow(cells)
			updateRows((rows) => paintRows(rows, primaryKeyColumn, patches))
		}

		async function track<Result>(write: Promise<Result>): Promise<Result> {
			const result = await write
			writes.committed += 1
			return result
		}

		function saveCells(request: CellsRequest): Promise<CellWriteOutcome[]> {
			const { primaryKeyColumn, cells, selectPaint, send } = request
			return queueCellWrites({
				queue: writes.rows,
				keyColumn: primaryKeyColumn,
				cells,
				paint: (painted) =>
					paintCells(primaryKeyColumn, selectPaint ? selectPaint(painted) : painted),
				send: async (ready) => {
					const results = await send(ready)
					if (results.some((result) => result.status === 'fulfilled'))
						writes.committed += 1
					return results
				},
				onKeysChange: (nextKeys) =>
					updateRows((rows) => rekeyRows(rows, primaryKeyColumn, nextKeys))
			})
		}

		async function deleteRows<Result>(
			request: DeleteRequest<Result>
		): Promise<RowDeleteOutcome<Result>> {
			const { primaryKeyColumn, shownRows, rows, send } = request
			const view = latestRef.current.viewSignature
			const positions = new Map(
				shownRows.map((row, index) => [getDatabaseKey(row, primaryKeyColumn), index])
			)
			const keys = rows.map((row) => getDatabaseKey(row, primaryKeyColumn))
			const isOverlapping = Array.from(writes.rows.values()).some((row) => row.deletes > 0)
			const outcome = await queueRowDeletes({
				queue: writes.rows,
				keys,
				hide: () =>
					setTableData(
						(shown) => shown && removeRowsByPrimaryKey(shown, primaryKeyColumn, keys)
					),
				restore: (confirmed) => {
					if (!isShown() || latestRef.current.viewSignature !== view) return
					const removed = rows.map((row, index) => ({
						row: confirmRow(row, primaryKeyColumn, confirmed[index]),
						index: positions.get(keys[index]) ?? shownRows.length
					}))
					setTableData((shown) => shown && restoreRows(shown, primaryKeyColumn, removed))
				},
				send: (currentKeys) => track(send(currentKeys))
			})
			// The kept positions do not fit another view, or a page that had other rows hidden.
			const isMisplaced = isOverlapping || latestRef.current.viewSignature !== view
			if (outcome.status === 'failed' && isMisplaced) reload()
			return outcome
		}

		function addRows(added: Row[]) {
			setTableData((shown) => shown && appendRows(shown, added))
		}

		function removeAddedRows(added: Row[]) {
			const doomed = new Set(added)
			setTableData((shown) => {
				if (!shown) return shown
				const rows = shown.rows.filter((row) => !doomed.has(row))
				const removedCount = shown.rows.length - rows.length
				if (removedCount === 0) return shown
				return { ...shown, rows, totalCount: shown.totalCount - removedCount }
			})
		}

		return {
			id: `${connectionId}::${tableName}`,
			isShown,
			reload,
			track,
			paintCells,
			saveCells,
			deleteRows,
			addRows,
			removeAddedRows
		}
	}, [])

	return { openTable }
}
