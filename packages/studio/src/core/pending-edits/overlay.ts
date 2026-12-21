import { groupByRow, paintRows } from '@studio/shared/utils/row-identity'
import type { PendingEdit } from './pending-edits-store'

/**
 * Repaints buffered dry-mode edits over rows freshly loaded from the
 * database. Every reload path (table switch, page/sort/filter change,
 * live-monitor refresh) replaces the grid rows with database values; without
 * this overlay the grid would show the original values while the
 * pending-changes bar still counts N unsaved edits, and Apply would write
 * values the user can no longer see. Rows are matched by the key the database
 * knows them under, so a staged key edit never lands on another row and edits
 * whose row is not on the current page stay buffered but untouched.
 */
export function overlayPendingEditsOnRows(
	rows: Record<string, unknown>[],
	edits: PendingEdit[]
): Record<string, unknown>[] {
	if (edits.length === 0) return rows

	const cells = edits.map(function (edit) {
		return { key: edit.primaryKeyValue, column: edit.columnName, value: edit.newValue }
	})
	return paintRows(rows, edits[0].primaryKeyColumn, groupByRow(cells))
}
