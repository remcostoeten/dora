import { RowChangedError, WriteFailedError } from '@studio/core/data-provider'
import type { SourceCaps } from '@studio/features/connections/source-caps'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { isConnectionUnavailableError } from '@studio/shared/utils/error-messages'

const IMPORT_CHUNK_SIZE = 100
const MAX_LISTED_ERRORS = 100
const PAUSE_INTERVAL_MS = 50

export type ImportRow = {
	/** Where the row stands in its source, for error messages. */
	position: number
	values: Record<string, unknown>
}

/** Every row of an import is in exactly one of these, so they add up to its total. */
export type ImportCounts = {
	saved: number
	failed: number
	/** Rows the database may or may not have saved, because its answer was lost. */
	unknown: number
	notAttempted: number
}

export type ImportRequest = {
	total: number
	/** Builds one part of the rows, so a large file is never converted all at once. */
	readRows: (start: number, end: number) => ImportRow[]
	/** What a row position counts. */
	unit: 'Line' | 'Row'
	stopOnError: boolean
	signal: AbortSignal
	onProgress: (counts: ImportCounts) => void
}

export type ImportSummary = ImportCounts & {
	wasCancelled: boolean
	/** The first errors, at most 100. */
	errors: string[]
	errorCount: number
}

type Writer = {
	chunkSize: number
	insert: (rows: Record<string, unknown>[]) => Promise<unknown>
}

type Attempt = Omit<ImportCounts, 'notAttempted'> & {
	problem?: string
	canRetryRows?: boolean
	/** The next write would fail too, or leave a gap nobody can find. */
	mustStop?: boolean
}

/**
 * @name getImportChunkSize
 * @description Rows are sent one at a time to an engine that can save part of a failed batch, because only then the outcome of each row is known.
 * @example
 * const chunkSize = getImportChunkSize(getSourceCaps(connection))
 */
export function getImportChunkSize(caps: SourceCaps): number {
	return caps.hasAtomicBatches ? IMPORT_CHUNK_SIZE : 1
}

/**
 * @name isCleanImport
 * @description Tells whether the database confirmed every row of an import.
 * @example
 * if (isCleanImport(summary)) closeDialog()
 */
export function isCleanImport({ failed, unknown, notAttempted }: ImportCounts): boolean {
	return failed + unknown + notAttempted === 0
}

async function attemptInsert(rows: ImportRow[], insert: Writer['insert']): Promise<Attempt> {
	const total = rows.length
	try {
		await insert(rows.map((row) => row.values))
		return { saved: total, failed: 0, unknown: 0 }
	} catch (error) {
		const message = formatBackendError(error).trim().replace(/\.$/, '')
		if (error instanceof WriteFailedError && error.savedNothing) {
			const mustStop = isConnectionUnavailableError(message)
			return {
				saved: 0,
				failed: total,
				unknown: 0,
				problem: `${message}.`,
				canRetryRows: total > 1 && !mustStop,
				mustStop
			}
		}
		if (error instanceof RowChangedError) {
			const saved = Math.min(error.affectedRows, total)
			if (saved === total) return { saved, failed: 0, unknown: 0 }
			const hint = total > 1 ? ' The database did not say which rows it left out.' : ''
			return { saved, failed: total - saved, unknown: 0, problem: `${message}.${hint}` }
		}
		const subject = total > 1 ? 'These rows' : 'This row'
		return {
			saved: 0,
			failed: 0,
			unknown: total,
			problem: `${message}. ${subject} may have been saved, so Dora did not try again.`,
			mustStop: true
		}
	}
}

function describePosition(unit: ImportRequest['unit'], rows: ImportRow[]): string {
	const first = rows[0].position
	const last = rows[rows.length - 1].position
	return rows.length === 1 ? `${unit} ${first}` : `${unit}s ${first} to ${last}`
}

/**
 * @name importRows
 * @description Writes rows in order, one chunk after the other, and accounts for each of them. A failed chunk is tried again row by row only when the database proved that it saved nothing. Stops when the connection or an answer is lost.
 * @example
 * const summary = await importRows(request, { chunkSize: 100, insert: (rows) => insertRows(table, rows) })
 */
export async function importRows(
	request: ImportRequest,
	{ chunkSize, insert }: Writer
): Promise<ImportSummary> {
	const { total, readRows, unit, stopOnError, signal, onProgress } = request
	const counts: ImportCounts = { saved: 0, failed: 0, unknown: 0, notAttempted: total }
	const errors: string[] = []
	let errorCount = 0
	let hasStopped = false
	let lastPause = performance.now()

	function canContinue() {
		return !hasStopped && !signal.aborted
	}

	async function letInterfaceRespond() {
		if (performance.now() - lastPause < PAUSE_INTERVAL_MS) return
		onProgress({ ...counts })
		await new Promise((resolve) => setTimeout(resolve, 0))
		lastPause = performance.now()
	}

	async function send(rows: ImportRow[]) {
		const attempt = await attemptInsert(rows, insert)
		if (attempt.canRetryRows) {
			for (const row of rows) {
				if (!canContinue()) return
				await send([row])
			}
			return
		}

		counts.saved += attempt.saved
		counts.failed += attempt.failed
		counts.unknown += attempt.unknown
		counts.notAttempted -= rows.length
		if (attempt.problem) {
			errorCount += 1
			if (errors.length < MAX_LISTED_ERRORS)
				errors.push(`${describePosition(unit, rows)}: ${attempt.problem}`)
			hasStopped = stopOnError || attempt.mustStop === true
		}
		await letInterfaceRespond()
	}

	for (let start = 0; start < total && canContinue(); start += chunkSize) {
		await send(readRows(start, start + chunkSize))
	}

	return {
		...counts,
		wasCancelled: signal.aborted && counts.notAttempted > 0,
		errors,
		errorCount
	}
}
