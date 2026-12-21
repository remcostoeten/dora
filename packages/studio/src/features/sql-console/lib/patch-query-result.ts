import type { QueryRowRange, QueryRowSource } from '@studio/core/data-provider/query-row-source'
import { filterResultRows } from './filter-result-rows'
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

	filtered(offsets: readonly number[], text: string) {
		const hidden = new Set(this.deleted)
		const replaced = [...this.patches.keys()].sort((a, b) => a - b)
		const removed = filteredDeletions(
			offsets,
			[...new Set([...hidden, ...replaced])].sort((a, b) => a - b)
		)
		const inserted: number[] = []
		const additions: number[] = []
		for (const index of replaced) {
			const row = this.patches.get(index)
			if (!row || hidden.has(index) || !filterResultRows([row], text).length) continue
			const position = lowerBound(offsets, index)
			inserted.push(position - lowerBound(removed, position) + additions.length)
			additions.push(index)
		}
		return {
			count: offsets.length - removed.length + additions.length,
			at: (visible: number) => {
				const before = lowerBound(inserted, visible)
				if (inserted[before] === visible) return { index: additions[before], position: -1 }
				const position = originalIndex(visible - before, removed)
				return { index: offsets[position], position }
			}
		}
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
