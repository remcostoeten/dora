import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CommandPalette } from '@/features/command-palette/command-palette'

const adapter = {
	connectToDatabase: vi.fn(() => Promise.resolve()),
	getSchema: vi.fn(() => Promise.resolve({ ok: false })),
	getScripts: vi.fn(() => Promise.resolve({ ok: false })),
	getSnippetFolders: vi.fn(() => Promise.resolve({ ok: false }))
}
const dockerStatus = { data: { available: false } }
const containers = { data: [] }
const history = { history: [] }

vi.mock('@studio/core/data-provider', () => ({
	useAdapter: () => adapter
}))

vi.mock('@studio/features/docker-manager/api/queries/use-containers', () => ({
	useDockerAvailability: () => dockerStatus,
	useContainers: () => containers
}))

vi.mock('@studio/features/sql-console/stores/query-history-store', () => ({
	useQueryHistory: () => history
}))

function renderPalette() {
	render(
		<CommandPalette
			open
			onOpenChange={vi.fn()}
			activeNavId='database-studio'
			onNavigate={vi.fn()}
			connections={[]}
			activeConnectionId=''
			selectedTableId=''
			onSelectConnection={vi.fn()}
			onCreateConnection={vi.fn()}
			onEditConnection={vi.fn()}
			onDeleteConnection={vi.fn()}
			onSelectTable={vi.fn()}
		/>
	)
}

function activeIndex() {
	return screen
		.getAllByRole('option')
		.find((option) => option.getAttribute('aria-selected') === 'true')
		?.getAttribute('data-index')
}

describe('CommandPalette', () => {
	it('keeps the arrow-key selection when the list scrolls under a still cursor', () => {
		renderPalette()
		const input = screen.getByRole('combobox')
		const hovered = screen.getAllByRole('option')[1]

		fireEvent.mouseMove(hovered, { screenX: 300, screenY: 200 })
		fireEvent.keyDown(input, { key: 'ArrowDown' })
		fireEvent.keyDown(input, { key: 'ArrowDown' })
		fireEvent.keyDown(input, { key: 'ArrowDown' })
		expect(activeIndex()).toBe('3')

		fireEvent.mouseMove(screen.getAllByRole('option')[0], { screenX: 300, screenY: 200 })
		expect(activeIndex()).toBe('3')
	})

	it('follows the pointer when it actually moves', () => {
		renderPalette()
		const options = screen.getAllByRole('option')

		fireEvent.mouseMove(options[0], { screenX: 300, screenY: 200 })
		fireEvent.mouseMove(options[2], { screenX: 300, screenY: 260 })
		expect(activeIndex()).toBe('2')
	})
})
