import { beforeEach, describe, expect, it, vi } from 'vitest'
import { commands } from '@studio/lib/bindings'
import { createTauriKvAdapter } from '@studio/features/kv-studio/tauri-adapter'

vi.mock('@studio/lib/bindings', () => ({
	commands: {
		kvScan: vi.fn(),
		kvRead: vi.fn(),
		kvSetString: vi.fn(),
		kvListRemoveAt: vi.fn()
	}
}))

const binaryKey = { encoding: 'base_64' as const, value: '/wA=' }
const binaryValue = { encoding: 'base_64' as const, value: 'AAEC' }

describe('tauri KV adapter', function () {
	beforeEach(function () {
		vi.clearAllMocks()
		vi.mocked(commands.kvScan).mockResolvedValue({
			status: 'ok',
			data: { cursor: 0, keys: [{ key: binaryKey, dataType: 'string', ttlMs: null }] }
		} as never)
		vi.mocked(commands.kvRead).mockResolvedValue({
			status: 'ok',
			data: { value: { type: 'string', value: binaryValue, truncated: false } }
		} as never)
		vi.mocked(commands.kvSetString).mockResolvedValue({ status: 'ok', data: null } as never)
	})

	it('writes binary keys and values back as their original bytes', async function () {
		const adapter = createTauriKvAdapter('conn')
		const page = await adapter.scan({ cursor: '0' })
		const key = page.keys[0].name
		const value = await adapter.getValue(key)
		if (value.type !== 'string') throw new Error('expected a string value')

		await adapter.setValue(key, value)

		expect(vi.mocked(commands.kvRead).mock.calls[0][1].key).toEqual(binaryKey)
		expect(vi.mocked(commands.kvSetString).mock.calls[0]).toEqual([
			'conn',
			binaryKey,
			binaryValue,
			true
		])
	})

	it('writes a text value typed by the user as UTF-8', async function () {
		const adapter = createTauriKvAdapter('conn')
		await adapter.setValue('greeting', { type: 'string', value: 'hello' })

		expect(vi.mocked(commands.kvSetString).mock.calls[0]).toEqual([
			'conn',
			{ encoding: 'utf_8', value: 'greeting' },
			{ encoding: 'utf_8', value: 'hello' },
			true
		])
	})

	it('refuses to overwrite a key with a partly loaded string', async function () {
		const adapter = createTauriKvAdapter('conn')

		await expect(
			adapter.setValue('big', { type: 'string', value: 'start', truncated: true })
		).rejects.toThrow('it was not saved')
		expect(commands.kvSetString).not.toHaveBeenCalled()
	})

	it('removes nothing when the stored list is too large to compare in full', async function () {
		const items = ['a', 'b', 'c'].map((value) => ({ encoding: 'utf_8', value }))
		vi.mocked(commands.kvRead).mockResolvedValue({
			status: 'ok',
			data: { value: { type: 'list', items, total_items: 5000, has_more: true } }
		} as never)
		const adapter = createTauriKvAdapter('conn')

		await expect(adapter.setValue('big', { type: 'list', items: ['a'] })).rejects.toThrow(
			'it was not saved'
		)
		expect(commands.kvListRemoveAt).not.toHaveBeenCalled()
	})
})
