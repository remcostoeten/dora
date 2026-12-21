import { getDatabaseKey, isSameDatabaseRow } from '@studio/shared/utils/row-identity'
import { getCellKey, parseCellKey } from '../components/data-grid/selection'
import type { CellPosition } from '../components/data-grid/types'

type Row = Record<string, unknown>

/** Returns where a row is now, or null when it is no longer shown. */
export type FollowRow = (rowIndex: number) => number | null

/**
 * @name followRows
 * @description Compares the rows on screen before and after a change. Returns null when every row is still in its place, otherwise a function that tells where a row went.
 * @example
 * const follow = followRows([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1 }], 'id')
 * follow?.(0) // 1
 */
export function followRows(
	previous: Row[],
	next: Row[],
	primaryKeyColumn: string
): FollowRow | null {
	if (previous === next) return null
	function isInPlace(rowIndex: number) {
		return (
			rowIndex < next.length &&
			isSameDatabaseRow(previous[rowIndex], next[rowIndex], primaryKeyColumn)
		)
	}
	if (previous.every((_row, rowIndex) => isInPlace(rowIndex))) return null

	const positions = new Map(
		next.map((row, rowIndex) => [getDatabaseKey(row, primaryKeyColumn), rowIndex])
	)
	return function follow(rowIndex) {
		if (rowIndex >= previous.length) return null
		if (isInPlace(rowIndex)) return rowIndex
		return positions.get(getDatabaseKey(previous[rowIndex], primaryKeyColumn)) ?? null
	}
}

/**
 * @name followCell
 * @description Moves a cell position along with its row, or returns null when that row is gone.
 * @example
 * followCell({ row: 0, col: 2 }, follow)
 */
export function followCell(cell: CellPosition | null, follow: FollowRow): CellPosition | null {
	if (!cell) return null
	const row = follow(cell.row)
	if (row === null) return null
	return row === cell.row ? cell : { ...cell, row }
}

/**
 * @name followRowSelection
 * @description Moves selected row indexes along with their rows and leaves out rows that are gone.
 * @example
 * followRowSelection(new Set([0]), follow)
 */
export function followRowSelection(selected: Set<number>, follow: FollowRow): Set<number> {
	if (selected.size === 0) return selected
	return new Set(Array.from(selected).flatMap((rowIndex) => follow(rowIndex) ?? []))
}

/**
 * @name followCellSelection
 * @description Moves selected cells along with their rows and leaves out cells of rows that are gone.
 * @example
 * followCellSelection(new Set(['0:2']), follow)
 */
export function followCellSelection(selected: Set<string>, follow: FollowRow): Set<string> {
	if (selected.size === 0) return selected
	return new Set(
		Array.from(selected).flatMap((cellKey) => {
			const { row, col } = parseCellKey(cellKey)
			const rowIndex = follow(row)
			return rowIndex === null ? [] : getCellKey(rowIndex, col)
		})
	)
}
