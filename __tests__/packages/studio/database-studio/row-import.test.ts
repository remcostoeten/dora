import { describe, expect, it, vi } from 'vitest'
import { RowChangedError, WriteFailedError } from '@studio/core/data-provider'
import {
	importRows,
	type ImportRequest,
	type ImportSummary
} from '@studio/features/database-studio/utils/row-import'

const UNIQUE = 'duplicate key value'

function createRequest(total: number, options: Partial<ImportRequest> = {}): ImportRequest {
	return {
		total,
		readRows: (start, end) =>
			Array.from({ length: Math.min(end, total) - start }, (_, index) => ({
				position: start + index + 1,
				values: { n: start + index + 1 }
			})),
		unit: 'Row',
		stopOnError: false,
		signal: new AbortController().signal,
		onProgress: vi.fn(),
		...options
	}
}

/** A table that refuses some values. Like Postgres, it saves all rows of a call or none. */
function createAtomicTable(refused: number[]) {
	const saved: unknown[] = []
	const insert = vi.fn(async (rows: Record<string, unknown>[]) => {
		if (rows.some((row) => refused.includes(Number(row.n))))
			throw new WriteFailedError(UNIQUE, true)
		saved.push(...rows.map((row) => row.n))
	})
	return { saved, insert }
}

function getCounts({ saved, failed, unknown, notAttempted }: ImportSummary) {
	return [saved, failed, unknown, notAttempted]
}

describe('importRows', () => {
	it('sends chunks in order and saves the valid rows of a refused chunk', async () => {
		const table = createAtomicTable([150])
		const summary = await importRows(createRequest(250), {
			chunkSize: 100,
			insert: table.insert
		})

		expect(getCounts(summary)).toEqual([249, 1, 0, 0])
		expect(summary.errors).toEqual([`Row 150: ${UNIQUE}.`])
		expect(table.saved).toEqual(
			Array.from({ length: 250 }, (_, index) => index + 1).filter((n) => n !== 150)
		)
		expect(table.insert).toHaveBeenCalledTimes(103)
	})

	it.each([100, 1])('stops at the first bad row with chunks of %i', async (chunkSize) => {
		const table = createAtomicTable([150])
		const summary = await importRows(createRequest(250, { stopOnError: true }), {
			chunkSize,
			insert: table.insert
		})

		expect(getCounts(summary)).toEqual([149, 1, 0, 100])
		expect(table.saved).toHaveLength(149)
	})

	it.each([
		{ savedNothing: false, counts: [0, 0, 100, 150] },
		{ savedNothing: true, counts: [0, 100, 0, 150] }
	])('stops without a retry when the connection is lost', async ({ savedNothing, counts }) => {
		const insert = vi.fn().mockRejectedValue(new WriteFailedError('connection closed', savedNothing))
		const summary = await importRows(createRequest(250), { chunkSize: 100, insert })

		expect(getCounts(summary)).toEqual(counts)
		expect(insert).toHaveBeenCalledOnce()
	})

	it('says which rows may have been saved when an answer was lost', async () => {
		const insert = vi.fn().mockRejectedValue(new WriteFailedError('connection closed', false))
		const summary = await importRows(createRequest(250), { chunkSize: 100, insert })
		expect(summary.errors[0]).toContain('Rows 1 to 100: connection closed. These rows may')
	})

	it('counts a single row whose answer was lost as unknown', async () => {
		const insert = vi.fn().mockRejectedValue(new Error('IPC failed'))
		const summary = await importRows(createRequest(1), { chunkSize: 100, insert })
		expect(getCounts(summary)).toEqual([0, 0, 1, 0])
	})

	it('counts the rows the database reports when a chunk saves fewer', async () => {
		const insert = vi
			.fn()
			.mockRejectedValueOnce(new RowChangedError('Inserted 97 of 100 row(s)', 97))
			.mockResolvedValue(undefined)
		const summary = await importRows(createRequest(120), { chunkSize: 100, insert })

		expect(getCounts(summary)).toEqual([117, 3, 0, 0])
		expect(insert).toHaveBeenCalledTimes(2)
		expect(summary.errors[0]).toContain('Rows 1 to 100: Inserted 97 of 100 row(s).')
	})

	it('stops between two writes when it is cancelled', async () => {
		const controller = new AbortController()
		const insert = vi.fn(async () => controller.abort())
		const summary = await importRows(createRequest(250, { signal: controller.signal }), {
			chunkSize: 100,
			insert
		})

		expect(getCounts(summary)).toEqual([100, 0, 0, 150])
		expect(summary.wasCancelled).toBe(true)
	})

	it('keeps the first 100 errors and counts the others', async () => {
		const insert = vi.fn().mockRejectedValue(new WriteFailedError(UNIQUE, true))
		const summary = await importRows(createRequest(250), { chunkSize: 1, insert })
		expect(summary.errors).toHaveLength(100)
		expect(summary.errorCount).toBe(250)
	})
})
