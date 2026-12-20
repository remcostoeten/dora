import { describe, expect, it, vi } from 'vitest'
import type { QueryRowSource } from '@studio/core/data-provider/query-row-source'
import { searchRowSource } from '@studio/features/sql-console/lib/filter-result-rows'

function createSource(pages: Record<string, unknown>[][], onPage?: (index: number) => void) {
	return {
		rows: async () => [],
		async *pages() {
			for (let index = 0; index < pages.length; index++) {
				onPage?.(index)
				yield pages[index]
			}
		}
	} satisfies QueryRowSource
}

describe('searchRowSource', () => {
	it('finds matches on pages that were never loaded', async () => {
		const source = createSource([
			[{ city: 'Utrecht' }],
			[{ city: null }],
			[{ city: 'Amsterdam' }]
		])
		const matches = await searchRowSource(
			source,
			'AMSTER',
			new AbortController().signal,
			vi.fn()
		)
		expect(matches).toEqual([{ city: 'Amsterdam' }])
	})

	it('stops reading pages once aborted', async () => {
		const controller = new AbortController()
		const read: number[] = []
		const source = createSource([[{ id: 1 }], [{ id: 1 }], [{ id: 1 }]], (index) => {
			read.push(index)
			if (index === 1) controller.abort()
		})
		await searchRowSource(source, '1', controller.signal, vi.fn())
		expect(read).toEqual([0, 1])
	})
})
