import type { ColumnDefinition } from '../types'

/**
 * @name findSinglePrimaryKey
 * @description Returns the primary key column when the table has exactly one.
 * Row edits and deletes address rows by a single key column, so a composite
 * key returns undefined to keep a write from matching more than one row.
 *
 * @example
 * const primaryKeyColumn = findSinglePrimaryKey(tableData.columns)
 * if (!primaryKeyColumn) return notifyMissingPrimaryKey('delete rows')
 */
export function findSinglePrimaryKey(columns: ColumnDefinition[]) {
	const keys = columns.filter(function (column) {
		return column.primaryKey
	})
	return keys.length === 1 ? keys[0] : undefined
}
