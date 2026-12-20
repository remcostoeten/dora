import { describe, expect, it, vi } from 'vitest'
import type { KvValue } from '@studio/lib/bindings'
import { readWholeValue } from '@studio/features/kv-studio/read-whole-value'

function createStringReader(text: string) {
	const bytes = new TextEncoder().encode(text)
	return vi.fn(async ({ offset }: { offset: number }, limit: number): Promise<KvValue> => {
		const chunk = bytes.slice(offset, offset + limit)
		return {
			type: 'string',
			value: { encoding: 'base_64', value: btoa(String.fromCharCode(...chunk)) },
			total_bytes: bytes.length,
			truncated: offset + chunk.length < bytes.length
		}
	})
}

describe('readWholeValue', () => {
	it('joins a string split in the middle of a character', async () => {
		const text = `${'a'.repeat(999)}é${'b'.repeat(1500)}`
		const value = await readWholeValue(createStringReader(text), Number.POSITIVE_INFINITY)
		expect(value).toMatchObject({
			truncated: false,
			value: { encoding: 'utf_8', value: text }
		})
	})

	it('stops at the limit and reports the rest as not loaded', async () => {
		const value = await readWholeValue(createStringReader('a'.repeat(5000)), 1500)
		expect(value).toMatchObject({ truncated: true, value: { value: 'a'.repeat(1500) } })
	})

	it('follows list offsets and scan cursors', async () => {
		const item = (value: string) => ({ encoding: 'utf_8' as const, value })
		const list = await readWholeValue(
			async ({ offset }) => ({
				type: 'list',
				items: [item(`item-${offset}`)],
				offset,
				total_items: 3,
				has_more: offset < 2
			}),
			Number.POSITIVE_INFINITY
		)
		expect(list.type === 'list' && list.items.map((entry) => entry.value)).toEqual([
			'item-0',
			'item-1',
			'item-2'
		])

		const set = await readWholeValue(
			async ({ cursor }) =>
				cursor === 7
					? { type: 'set', members: [item('a'), item('b')], cursor: 0 }
					: { type: 'set', members: [item('a')], cursor: 7 },
			Number.POSITIVE_INFINITY
		)
		expect(set).toMatchObject({ members: [item('a'), item('b')], cursor: 0 })
	})

	it('refuses a value that changed between pages', async () => {
		const read = createStringReader('a'.repeat(1500))
		read.mockResolvedValueOnce({
			type: 'string',
			value: { encoding: 'utf_8', value: 'x'.repeat(1000) },
			total_bytes: 9999,
			truncated: true
		})
		await expect(readWholeValue(read, Number.POSITIVE_INFINITY)).rejects.toThrow('changed')
	})
})
