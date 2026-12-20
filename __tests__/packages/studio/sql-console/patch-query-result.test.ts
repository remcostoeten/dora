import { collectQueryRows } from '@studio/core/data-provider/query-row-source'
import { describe, expect, it, vi } from 'vitest'
import type { QueryRowRange, QueryRowSource } from '@studio/core/data-provider/query-row-source'
import {
	beginCellWrite,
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
	for (const oldestFirst of [true, false]) {
		it('restores A after two failures, oldest first = ' + oldestFirst, () => {
			const result = makeResult([{ id: 1, name: 'A' }])
			const first = beginCellWrite(result, 1, 'name', 'A', 'B')
			const edited = patchQueryResultCell(result, 0, result.rows[0], 'name', 'B')
			const second = beginCellWrite(edited, 1, 'name', 'B', 'C')
			const early = oldestFirst ? first(false) : second(false)
			expect(early.value).toBe(oldestFirst ? 'C' : 'B')
			expect(early.rollback).toBe(!oldestFirst)
			expect(oldestFirst ? second(false) : first(false)).toMatchObject({
				value: 'A',
				rollback: true
			})
		})
	}
	it('keeps the newest confirmation when an older write fails', () => {
		const result = makeResult([{ id: 1, name: 'A' }])
		const first = beginCellWrite(result, 1, 'name', 'A', 'B')
		const second = beginCellWrite(result, 1, 'name', 'B', 'C')
		second(true)
		expect(first(false)).toMatchObject({ value: 'C', rollback: false })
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
