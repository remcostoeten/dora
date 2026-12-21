import {
	appendRows,
	removeRowsByPrimaryKey
} from '@studio/features/database-studio/utils/studio-data'
import type { TableData } from '@studio/features/database-studio/types'
import {
	getDatabaseKey,
	groupByRow,
	paintRows,
	type RowCell
} from '@studio/shared/utils/row-identity'
import type { BatchCellMutation, CellMutation, Mutation } from './undo-store'

export type UndoDirection = 'undo' | 'redo'

type CellUpdate = { primaryKeyValue: unknown; columnName: string; newValue: unknown }

type UndoTarget = { connectionId?: string; tableName: string | null }

/**
 * @name isMutationOfTable
 * @description Tells whether a recorded change belongs to the given table. Undo works on the last change anywhere, which can be in a table that is no longer open.
 * @example
 * if (isMutationOfTable(mutation, { connectionId, tableName })) reload()
 */
export function isMutationOfTable(mutation: Mutation, target: UndoTarget): boolean {
	return mutation.connectionId === target.connectionId && mutation.tableName === target.tableName
}

/**
 * @name getCellUpdates
 * @description Returns the writes that undo or redo a recorded cell change. A row whose key was part of the change is found by the key it has now, not the one it had when it was recorded.
 * @example
 * getCellUpdates({ type: 'cell', primaryKeyColumn: 'id', primaryKeyValue: 1, columnName: 'id', previousValue: 1, newValue: 2, ...rest }, 'undo')
 * // [{ primaryKeyValue: 2, columnName: 'id', newValue: 1 }]
 */
export function getCellUpdates(
	mutation: CellMutation | BatchCellMutation,
	direction: UndoDirection
): CellUpdate[] {
	const cells = mutation.type === 'cell' ? [mutation] : mutation.cells
	const currentKeys = new Map<unknown, unknown>()
	if (direction === 'undo') {
		for (const cell of cells) {
			if (cell.columnName !== mutation.primaryKeyColumn) continue
			currentKeys.set(cell.primaryKeyValue, cell.newValue)
		}
	}
	return cells.map((cell) => ({
		primaryKeyValue: currentKeys.has(cell.primaryKeyValue)
			? currentKeys.get(cell.primaryKeyValue)
			: cell.primaryKeyValue,
		columnName: cell.columnName,
		newValue: direction === 'undo' ? cell.previousValue : cell.newValue
	}))
}

/**
 * @name paintMutation
 * @description Shows an undo or redo in the table before the database answers. The reload that follows brings in the real rows.
 * @example
 * setTableData((shown) => shown && paintMutation(shown, mutation, 'undo'))
 */
export function paintMutation(
	tableData: TableData,
	mutation: Mutation,
	direction: UndoDirection
): TableData {
	const { primaryKeyColumn } = mutation
	if (mutation.type !== 'row-delete') {
		const updates = getCellUpdates(mutation, direction)
		const cells: RowCell[] = updates.map((update) => ({
			key: update.primaryKeyValue,
			column: update.columnName,
			value: update.newValue
		}))
		const rows = paintRows(tableData.rows, mutation.primaryKeyColumn, groupByRow(cells))
		return rows === tableData.rows ? tableData : { ...tableData, rows }
	}
	if (!primaryKeyColumn) {
		return direction === 'undo' ? appendRows(tableData, mutation.rows) : tableData
	}
	if (direction === 'redo') {
		const keys = mutation.rows.map((row) => row[primaryKeyColumn])
		return removeRowsByPrimaryKey(tableData, primaryKeyColumn, keys)
	}
	const shownKeys = new Set(tableData.rows.map((row) => getDatabaseKey(row, primaryKeyColumn)))
	const missing = mutation.rows.filter((row) => !shownKeys.has(row[primaryKeyColumn]))
	return appendRows(tableData, missing)
}
