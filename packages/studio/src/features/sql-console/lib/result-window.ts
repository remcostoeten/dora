import { QUERY_PAGE_SIZE, type QueryRowRange } from '@studio/core/data-provider/query-row-source'

export const RESULT_WINDOW_MARGIN = 100
export const MAX_LOADED_RESULT_PAGES = 4

type LoadedRows = Map<number, Record<string, unknown>>

/**
 * @name getMissingRowBlock
 * @description Returns the page-aligned row range that must be fetched so the
 * visible window plus its margin is loaded, or null when it is already covered.
 *
 * @example
 * const block = getMissingRowBlock(loadedRows, 480, 520, result.rowCount)
 * if (block) await rowSource.rows(block)
 */
export function getMissingRowBlock(
	loadedRows: LoadedRows,
	windowStart: number,
	windowEnd: number,
	rowCount: number
): QueryRowRange | null {
	const first = Math.max(0, windowStart - RESULT_WINDOW_MARGIN)
	const last = Math.min(rowCount - 1, windowEnd + RESULT_WINDOW_MARGIN)
	let firstMissing = -1
	let lastMissing = -1

	for (let index = first; index <= last; index++) {
		if (loadedRows.has(index)) continue
		if (firstMissing === -1) firstMissing = index
		lastMissing = index
	}

	if (firstMissing === -1) return null

	return {
		start: Math.floor(firstMissing / QUERY_PAGE_SIZE) * QUERY_PAGE_SIZE,
		end: Math.min(rowCount, (Math.floor(lastMissing / QUERY_PAGE_SIZE) + 1) * QUERY_PAGE_SIZE)
	}
}

/**
 * @name mergeLoadedRows
 * @description Merges a fetched block into the loaded rows, keeps only the
 * pages nearest to the anchor row, and returns them ordered by row index.
 *
 * @example
 * setLoadedRows((current) => mergeLoadedRows(current, block.start, rows, windowStart))
 */
export function mergeLoadedRows(
	current: LoadedRows,
	blockStart: number,
	rows: Record<string, unknown>[],
	anchorRow: number
): LoadedRows {
	const merged = new Map(current)
	for (let offset = 0; offset < rows.length; offset++) {
		merged.set(blockStart + offset, rows[offset])
	}

	const anchorPage = Math.floor(anchorRow / QUERY_PAGE_SIZE)
	const pages = new Set<number>()
	for (const index of merged.keys()) pages.add(Math.floor(index / QUERY_PAGE_SIZE))

	const keptPages = new Set(
		Array.from(pages)
			.sort((a, b) => Math.abs(a - anchorPage) - Math.abs(b - anchorPage))
			.slice(0, MAX_LOADED_RESULT_PAGES)
	)

	const next: LoadedRows = new Map()
	const indexes = Array.from(merged.keys())
		.filter((index) => keptPages.has(Math.floor(index / QUERY_PAGE_SIZE)))
		.sort((a, b) => a - b)
	for (const index of indexes) {
		const row = merged.get(index)
		if (row) next.set(index, row)
	}

	return next
}
