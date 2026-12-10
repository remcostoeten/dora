import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readWorkspace, resetWorkspaceStore } from '@/core/workspace-store'
import { useWorkspaceShortcuts } from '@/pages/workspace/use-workspace-shortcuts'

const settings = { settings: { hideAi: false } }

vi.mock('@studio/core/data-provider', () => ({
	useIsTauri: () => false
}))

vi.mock('@studio/core/settings', () => ({
	useSettings: () => settings
}))

const actions = { handleConnectionSelect: vi.fn() } as any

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
})
