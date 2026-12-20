import type { QueryRowRange, QueryRowSource } from '@studio/core/data-provider/query-row-source'
import type { SqlQueryResult } from '../types'

type Row = Record<string, unknown>
const overlays = new WeakMap<SqlQueryResult, ResultOverlay>()

/**
 * @name originalIndex
 * @description Maps a visible index to its original offset, skipping sorted deleted positions.
 * @example
 * originalIndex(2, [0, 3])
 */
export function originalIndex(index: number, deleted: readonly number[]): number {
	let low = 0
	let high = deleted.length
	while (low < high) {
		const mid = Math.floor((low + high) / 2)
		if (deleted[mid] - mid <= index) low = mid + 1
		else high = mid
	}
	return index + low
}

class ResultOverlay implements QueryRowSource {
	constructor(
		readonly base: SqlQueryResult,
		readonly patches: ReadonlyMap<number, Row> = new Map(),
		readonly deleted: readonly number[] = []
	) {}

	read(index: number, row: Row): Row {
		return this.patches.get(index) ?? row
	}

	visible(rows: Row[], start: number): Row[] {
		const result: Row[] = []
		let deletion = lowerBound(this.deleted, start)
		for (let i = 0; i < rows.length; i++) {
			const index = start + i
			if (this.deleted[deletion] === index) deletion++
			else result.push(this.read(index, rows[i]))
		}
		return result
	}

	async rows(range: QueryRowRange): Promise<Row[]> {
		if (range.end <= range.start) return []
		const start = originalIndex(range.start, this.deleted)
		const end = Math.min(this.base.rowCount, originalIndex(range.end - 1, this.deleted) + 1)
		if (start >= end) return []
		const rows = this.base.rowSource
			? await this.base.rowSource.rows({ start, end })
			: this.base.rows.slice(start, end)
		return this.visible(rows, start)
	}

	async *pages(): AsyncIterable<Row[]> {
		if (!this.base.rowSource) {
			yield this.visible(this.base.rows, 0)
			return
		}
		let offset = 0
		for await (const page of this.base.rowSource.pages()) {
			yield this.visible(page, offset)
			offset += page.length
		}
	}
}

function patchedResult(overlay: ResultOverlay): SqlQueryResult {
	let materialized: Row[] | undefined
	const result = {
		...overlay.base,
		get rows() {
			return (materialized ??= overlay.visible(overlay.base.rows, 0))
		},
		rowCount: overlay.base.rowCount - overlay.deleted.length,
		rowSource: overlay.base.rowSource ? overlay : undefined
	}
	overlays.set(result, overlay)
	return result
}

function lowerBound(sorted: readonly number[], value: number) {
	let low = 0
	let high = sorted.length
	while (low < high) {
		const mid = Math.floor((low + high) / 2)
		if (sorted[mid] < value) low = mid + 1
		else high = mid
	}
	return low
}

/**
 * @name filteredDeletions
 * @description Locates deleted base offsets in the ordered search matches.
 * @example
 * filteredDeletions([3,5], [5])
 */
export function filteredDeletions(
	offsets: readonly number[],
	deleted: readonly number[]
): number[] {
	const matches: number[] = []
	for (const index of deleted) {
		const position = lowerBound(offsets, index)
		if (offsets[position] === index) matches.push(position)
	}
	return matches
}

/**
 * @name resultOverlay
 * @description Keeps fetches and search matches in the original result coordinate system.
 * @example
 * const overlay = resultOverlay(result)
 */
export function resultOverlay(result: SqlQueryResult): ResultOverlay {
	return overlays.get(result) ?? new ResultOverlay(result)
}

/**
 * @name patchQueryResultCell
 * @description Replaces one cell at its immutable original offset, including while its row is hidden.
 * @example
 * patchQueryResultCell(result, 2, row, 'name', 'Bob')
 */
export function patchQueryResultCell(
	result: SqlQueryResult,
	index: number,
	row: Row,
	column: string,
	value: unknown
): SqlQueryResult {
	const current = resultOverlay(result)
	const patches = new Map(current.patches)
	patches.set(index, { ...current.read(index, row), [column]: value })
	return patchedResult(new ResultOverlay(current.base, patches, current.deleted))
}

/**
 * @name setResultRowDeleted
 * @description Hides or restores a row independently of other pending deletes.
 * @example
 * setResultRowDeleted(result, 2, true)
 */
export function setResultRowDeleted(
	result: SqlQueryResult,
	index: number,
	deleted: boolean
): SqlQueryResult {
	const current = resultOverlay(result)
	const offsets = current.deleted.slice()
	const position = lowerBound(offsets, index)
	if ((offsets[position] === index) === deleted) return result
	if (deleted) offsets.splice(position, 0, index)
	else offsets.splice(position, 1)
	return patchedResult(new ResultOverlay(current.base, current.patches, offsets))
}

type CellState = {
	confirmed: unknown
	confirmedRevision: number
	nextRevision: number
	pending: Map<number, unknown>
}
const revisions = new WeakMap<SqlQueryResult, Map<unknown, Map<string, CellState>>>()

/**
 * @name beginCellWrite
 * @description Tracks confirmed and pending values for one result, key and column across tab changes.
 * @example
 * const settle = beginCellWrite(result, 1, 'name', 'Alice', 'Ali')
 */
export function beginCellWrite(
	result: SqlQueryResult,
	key: unknown,
	column: string,
	previous: unknown,
	value: unknown
) {
	const { base } = resultOverlay(result)
	const rows = revisions.get(base) ?? new Map<unknown, Map<string, CellState>>()
	revisions.set(base, rows)
	const cells = rows.get(key) ?? new Map<string, CellState>()
	rows.set(key, cells)
	const state: CellState = cells.get(column) ?? {
		confirmed: previous,
		confirmedRevision: 0,
		nextRevision: 0,
		pending: new Map()
	}
	cells.set(column, state)
	const revision = ++state.nextRevision
	state.pending.set(revision, value)
	return (success: boolean) => {
		state.pending.delete(revision)
		if (success && revision > state.confirmedRevision) {
			state.confirmedRevision = revision
			state.confirmed = value
		}
		let visibleRevision = state.confirmedRevision
		let visible = state.confirmed
		for (const [pendingRevision, pendingValue] of state.pending) {
			if (pendingRevision > visibleRevision) {
				visibleRevision = pendingRevision
				visible = pendingValue
			}
		}
		if (!state.pending.size) {
			cells.delete(column)
			if (!cells.size) rows.delete(key)
		}
		return {
			value: visible,
			rollback: !success && revision > visibleRevision,
			retry: !success && state.nextRevision === 1
		}
	}
}
