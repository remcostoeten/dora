import type { QueryRowSource } from '@studio/core/data-provider/query-row-source'

type ResultRow = Record<string, unknown>

const PROGRESS_INTERVAL_MS = 150

/**
 * @name filterResultRows
 * @description Returns the rows that contain the text in any column, ignoring case.
 *
 * @example
 * const matches = filterResultRows(result.rows, 'amsterdam')
 */
export function filterResultRows(rows: ResultRow[], text: string): ResultRow[] {
	if (!text) return rows
	const needle = text.toLowerCase()
	return rows.filter((row) =>
		Object.values(row).some((value) => String(value).toLowerCase().includes(needle))
	)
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
	onProgress: (matches: ResultRow[]) => void
): Promise<ResultRow[]> {
	const matches: ResultRow[] = []
	let reportedAt = performance.now()
	let reportedCount = 0

	for await (const page of source.pages()) {
		if (signal.aborted) return matches
		for (const row of filterResultRows(page, text)) matches.push(row)

		const now = performance.now()
		if (matches.length > reportedCount && now - reportedAt >= PROGRESS_INTERVAL_MS) {
			reportedAt = now
			reportedCount = matches.length
			onProgress([...matches])
		}
	}

	return matches
}
