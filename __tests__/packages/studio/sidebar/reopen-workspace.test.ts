import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	openTab,
	putTableSnapshot,
	readWorkspace,
	resetWorkspaceStore,
	setConnections
} from '@studio/core/workspace-store'
import { reopenWorkspace } from '@studio/features/sidebar/reopen-workspace'
import { commands } from '@studio/lib/bindings'

afterEach(() => {
	resetWorkspaceStore()
	vi.restoreAllMocks()
})

function openOldStorage() {
	setConnections([{ id: 'old', name: 'Old', type: 'postgres', createdAt: 1 }])
	openTab({ connectionId: 'old', tableId: 'public.users', tableName: 'users', label: 'users' })
	putTableSnapshot({
		connectionId: 'old',
		tableId: 'public.users',
		columns: [],
		rows: [{ id: 1 }],
		totalCount: 1,
		visibleColumns: [],
		offset: 0,
		limit: 50,
		fetchedAt: 1
	})
}

describe('reopenWorkspace', () => {
	it('drops everything of the old storage before it reloads', async () => {
		openOldStorage()
		vi.spyOn(commands, 'getSetting').mockResolvedValue({
			status: 'ok',
			data: JSON.stringify({ editorFontSize: 20 })
		})
		const disconnect = vi
			.spyOn(commands, 'disconnectFromDatabase')
			.mockResolvedValue({ status: 'ok', data: null })
		vi.spyOn(commands, 'initializeConnections').mockRejectedValue(new Error('busy'))
		const updateSettings = vi.fn()
		const reload = vi.fn(() => {
			const { tabs, connections, tableSnapshots } = readWorkspace()
			expect(tabs.tabs).toEqual([])
			expect(tabs.activeConnectionId).toBe('')
			expect(connections.ids).toEqual([])
			expect(tableSnapshots.byKey).toEqual({})
		})

		await reopenWorkspace({ updateSettings, reload })

		expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ editorFontSize: 20 }))
		expect(disconnect).toHaveBeenCalledExactlyOnceWith('old')
		expect(reload).toHaveBeenCalledOnce()
	})

	it('falls back to default settings after a reset', async () => {
		vi.spyOn(commands, 'getSetting').mockResolvedValue({ status: 'ok', data: null })
		vi.spyOn(commands, 'initializeConnections').mockResolvedValue({ status: 'ok', data: null })
		const updateSettings = vi.fn()
		await reopenWorkspace({ updateSettings, reload: vi.fn() })
		expect(updateSettings).toHaveBeenCalledWith(
			expect.objectContaining({ lastConnectionId: null, editorFontSize: 14 })
		)
	})
})
