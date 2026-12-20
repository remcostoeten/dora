import type { QueryRowSource } from '@studio/core/data-provider/query-row-source'

type ResultRow = Record<string, unknown>

type ReadRow = (index: number, row: ResultRow) => ResultRow

const PROGRESS_INTERVAL_MS = 150

/**
 * @name filterResultRows
 * @description Returns the rows that contain the text in any column, ignoring case.
 *
 * @example
 * const matches = filterResultRows(result.rows, 'amsterdam')
 */
export function filterResultRows(
	rows: ResultRow[],
	text: string,
	offsets?: number[],
	read?: ReadRow,
	start = 0
): ResultRow[] {
	if (!text && !offsets) return rows
	const needle = text.toLowerCase()
	return rows.filter((row, index) => {
		const offset = start + index
		const current = read?.(offset, row) ?? row
		if (
			text &&
			!Object.values(current).some((value) => String(value).toLowerCase().includes(needle))
		)
			return false
		offsets?.push(offset)
		return true
	})
}

/**
 * @name searchRowSource
 * @description Filters every page of a windowed result, not only the loaded
 * rows. Reports matches while it reads and stops when the signal aborts.
 *
 * @example
 * const matches = await searchRowSource(result.rowSource, 'amsterdam', signal, setMatches)
 */
export async function searchRowSource(
	source: QueryRowSource,
	text: string,
	signal: AbortSignal,
	onProgress: (matches: ResultRow[]) => void,
	offsets?: number[],
	read?: ReadRow
): Promise<ResultRow[]> {
	const matches: ResultRow[] = []
	let reportedAt = performance.now()
	let reportedCount = 0
	let start = 0

	for await (const page of source.pages()) {
		if (signal.aborted) return matches
		for (const row of filterResultRows(page, text, offsets, read, start)) matches.push(row)
		start += page.length

		const now = performance.now()
		if (matches.length > reportedCount && now - reportedAt >= PROGRESS_INTERVAL_MS) {
			reportedAt = now
			reportedCount = matches.length
			onProgress([...matches])
		}
	}

	return matches
}
