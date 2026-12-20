import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePendingEdits } from '@studio/core/pending-edits'
import { SettingsProvider } from '@studio/core/settings'
import { StorageSection } from '@studio/features/sidebar/components/storage-section'

const invoke = vi.fn(async (command: string) => {
	if (command === 'list_databases') {
		return [
			{ name: 'main', path: '/main.db', active: true },
			{ name: 'work', path: '/work.db', active: false }
		]
	}
	if (command === 'get_active_storage_path') return '/main.db'
	if (command === 'switch_storage') throw new Error('stopped before the reload')
	return null
})

function switchCalls() {
	return invoke.mock.calls.filter(([command]) => command === 'switch_storage')
}

async function openStorage() {
	render(
		<SettingsProvider>
			<StorageSection />
		</SettingsProvider>
	)
	return screen.findByRole('button', { name: 'Switch' })
}

function stageEdits(connectionId: string, ids: number[]) {
	const { result } = renderHook(() => usePendingEdits(connectionId))
	act(() =>
		result.current.addEdits(
			'public.users',
			ids.map((id) => ({
				primaryKeyColumn: 'id',
				primaryKeyValue: id,
				columnName: 'name',
				oldValue: 'a',
				newValue: 'b'
			}))
		)
	)
	return () => act(() => result.current.clearEdits())
}

describe('switching storage', () => {
	let clearStaged: (() => void)[] = []

	beforeEach(() => {
		invoke.mockClear()
		vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
	})

	afterEach(() => {
		clearStaged.forEach((clear) => clear())
		clearStaged = []
		cleanup()
		vi.unstubAllGlobals()
	})

	it('asks first when any connection has staged edits', async () => {
		clearStaged = [stageEdits('a', [1, 2]), stageEdits('b', [1])]
		const button = await openStorage()

		fireEvent.click(button)
		expect(screen.getByRole('status').textContent).toBe('3 staged edits will be lost.')
		expect(switchCalls()).toHaveLength(0)

		fireEvent.keyDown(button, { key: 'Escape' })
		expect(screen.queryByRole('status')).toBeNull()

		fireEvent.click(button)
		await act(async () =>
			fireEvent.click(screen.getByRole('button', { name: 'Confirm switch' }))
		)
		expect(switchCalls()).toHaveLength(1)
	})

	it('names the staged edits before a reset', async () => {
		clearStaged = [stageEdits('a', [1])]
		await openStorage()
		fireEvent.click(screen.getByRole('button', { name: 'Reset database' }))
		expect(screen.getByRole('status').textContent).toBe('1 staged edit will be lost.')
	})

	it('switches at once without staged edits', async () => {
		const button = await openStorage()
		await act(async () => fireEvent.click(button))
		expect(switchCalls()).toHaveLength(1)
	})
})
