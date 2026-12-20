import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
	openTab,
	readWorkspace,
	resetWorkspaceStore,
	setActiveConnection,
	setActiveNav
} from '@/core/workspace-store'
import { useWorkspaceShortcuts } from '@/pages/workspace/use-workspace-shortcuts'

const settings = { settings: { hideAi: false } }

const adapter = vi.hoisted(() => ({
	disconnectFromDatabase: vi.fn(),
	connectToDatabase: vi.fn()
}))

vi.mock('@studio/core/data-provider', () => ({
	useAdapter: () => adapter,
	useIsTauri: () => false
}))

vi.mock('@studio/core/settings', () => ({
	useSettings: () => settings
}))

const actions = { handleConnectionSelect: vi.fn(), handleCloseConnection: vi.fn() } as any

function Harness() {
	useWorkspaceShortcuts({ actions })
	return (
		<div onKeyDown={(event) => event.stopPropagation()}>
			<textarea aria-label='editor' />
		</div>
	)
}

describe('useWorkspaceShortcuts', () => {
	beforeEach(() => {
		resetWorkspaceStore()
		vi.clearAllMocks()
	})

	it('opens the command palette from an editor that swallows Ctrl+K', () => {
		render(<Harness />)
		const editor = screen.getByLabelText('editor')
		editor.addEventListener('keydown', (event) => event.stopPropagation())

		fireEvent.keyDown(editor, { key: 'k', code: 'KeyK', ctrlKey: true })

		expect(readWorkspace().uiChrome.commandPalette.open).toBe(true)
	})

	it('leaves Ctrl+K alone when an earlier listener already handled it', () => {
		render(<Harness />)
		function claim(event: KeyboardEvent) {
			event.preventDefault()
			event.stopPropagation()
		}
		window.addEventListener('keydown', claim, true)

		fireEvent.keyDown(screen.getByLabelText('editor'), { key: 'k', ctrlKey: true })
		window.removeEventListener('keydown', claim, true)

		expect(readWorkspace().uiChrome.commandPalette.open).toBe(false)
	})

	it.each(['sql-console', 'settings', 'docker', 'kv-studio'])(
		'never disconnects on Ctrl+W in %s',
		(navId) => {
			setActiveConnection('a')
			openTab({ connectionId: 'a', tableId: 'users', tableName: 'users', label: 'users' })
			setActiveNav(navId)
			render(<Harness />)

			fireEvent.keyDown(document.body, { key: 'w', code: 'KeyW', ctrlKey: true })

			expect(actions.handleCloseConnection).not.toHaveBeenCalled()
			expect(readWorkspace().tabs.openConnectionIds).toContain('a')
		}
	)

	it('closes only the open table tab on Ctrl+W in the database view', () => {
		setActiveConnection('a')
		openTab({ connectionId: 'a', tableId: 'users', tableName: 'users', label: 'users' })
		setActiveNav('database-studio')
		render(<Harness />)

		fireEvent.keyDown(document.body, { key: 'w', code: 'KeyW', ctrlKey: true })
		expect(actions.handleCloseConnection).not.toHaveBeenCalled()

		fireEvent.keyDown(document.body, { key: 'w', code: 'KeyW', ctrlKey: true })
		expect(actions.handleCloseConnection).toHaveBeenCalledWith('a')
	})

	it('reconnects and then refreshes the schema', async () => {
		const steps: string[] = []
		adapter.disconnectFromDatabase.mockImplementation(async () => {
			steps.push('disconnect')
			return { ok: true, data: undefined }
		})
		adapter.connectToDatabase.mockImplementation(async () => {
			steps.push('connect')
			return { ok: true, data: { connected: true, fileSources: null, error: null } }
		})
		function onRefresh(event: Event) {
			steps.push(`refresh ${(event as CustomEvent).detail.connectionId}`)
		}
		window.addEventListener('dora-schema-refresh', onRefresh)
		setActiveConnection('a')
		render(<Harness />)

		const combo = { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true }
		fireEvent.keyDown(document.body, combo)
		fireEvent.keyDown(document.body, combo)

		await waitFor(() => expect(steps).toEqual(['disconnect', 'connect', 'refresh a']))
		window.removeEventListener('dora-schema-refresh', onRefresh)
	})
})
