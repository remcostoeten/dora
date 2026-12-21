import { collectQueryRows } from '@studio/core/data-provider/query-row-source'
import { describe, expect, it, vi } from 'vitest'
import type { QueryRowRange, QueryRowSource } from '@studio/core/data-provider/query-row-source'
import {
	filteredDeletions,
	originalIndex,
	patchQueryResultCell,
	resultOverlay,
	setResultRowDeleted
} from '@studio/features/sql-console/lib/patch-query-result'
import type { SqlQueryResult } from '@studio/features/sql-console/types'

function createMockRowSource(pages: Record<string, unknown>[][]): QueryRowSource {
	const flat = pages.flat()
	return {
		async rows(range: QueryRowRange) {
			return flat.slice(range.start, range.end)
		},
		async *pages() {
			for (const page of pages) {
				yield page
			}
		}
	}
}

function makeResult(rows: Record<string, unknown>[], rowSource?: QueryRowSource): SqlQueryResult {
	return {
		resultId: 'res-1',
		columns: ['id', 'name'],
		rows,
		rowCount: rowSource ? 3 : rows.length,
		executionTime: 4,
		queryType: 'SELECT',
		rowSource
	}
}

describe('patch-query-result', () => {
	it('rechecks edits and rollbacks against already scanned offsets', () => {
		const rows = [
			{ id: 1, name: 'Bob' },
			{ id: 2, name: 'Alice' },
			{ id: 3, name: 'Bob' }
		]
		const base = makeResult([], createMockRowSource([rows]))
		const removed = patchQueryResultCell(base, 0, rows[0], 'name', 'Alice')
		const added = patchQueryResultCell(removed, 1, rows[1], 'name', 'Bob')
		const matches = resultOverlay(added).filtered([0, 2], 'bob')
		expect(matches.count).toBe(2)
		expect(matches.at(0).index).toBe(1)
		expect(matches.at(1).index).toBe(2)
		const rollback = patchQueryResultCell(added, 0, rows[0], 'name', 'Bob')
		expect(resultOverlay(rollback).filtered([0, 2], 'bob').count).toBe(3)
	})

	it('applies edits and independent delete rollbacks to pages and JSON', async () => {
		const rows = [
			{ id: 1, name: 'Alice' },
			{ id: 2, name: 'Bob' },
			{ id: 3, name: 'Carol' }
		]
		const source = createMockRowSource([rows.slice(0, 1), rows.slice(1)])
		const base = makeResult(rows.slice(0, 1), source)
		const edited = patchQueryResultCell(base, 2, rows[2], 'name', 'Caroline')
		const first = setResultRowDeleted(edited, 0, true)
		const second = setResultRowDeleted(first, 1, true)
		expect(second.rows).toEqual([])
		expect(second.rowCount).toBe(1)
		expect(await collectQueryRows(second)).toEqual([{ id: 3, name: 'Caroline' }])
		const restored = setResultRowDeleted(setResultRowDeleted(second, 0, false), 1, false)
		expect(await restored.rowSource!.rows({ start: 0, end: 3 })).toEqual([
			rows[0],
			rows[1],
			{ id: 3, name: 'Caroline' }
		])
	})
	it('reads only the requested range after deleting a distant row', async () => {
		const source = createMockRowSource([])
		const read = vi.spyOn(source, 'rows')
		const result = setResultRowDeleted({ ...makeResult([], source), rowCount: 110000 }, 5, true)
		await result.rowSource!.rows({ start: 100000, end: 100010 })
		expect(read).toHaveBeenCalledWith({ start: 100001, end: 100011 })
	})
	it('maps late pages and filtered rows through the current deletions', async () => {
		const rows = [
			{ id: 1, name: 'Alice' },
			{ id: 2, name: 'Bob' },
			{ id: 3, name: 'Carol' }
		]
		const source = createMockRowSource([rows])
		const base = makeResult(rows.slice(0, 1), source)
		const pending = source.rows({ start: 0, end: 3 })
		const result = setResultRowDeleted(base, 0, true)
		const overlay = resultOverlay(result)
		expect(overlay.visible(await pending, 0)).toEqual(rows.slice(1))
		expect(originalIndex(0, filteredDeletions([0, 2], overlay.deleted))).toBe(1)
	})
})
