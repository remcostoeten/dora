import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColumnDefinition } from '@studio/features/database-studio/types'
import { GridHarness, createGridSpies } from './grid-harness'

vi.mock('@studio/core/settings', () => ({
	useSettings: () => ({ settings: { privacyMaskData: false } })
}))

beforeEach(() => {
	sessionStorage.clear()
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
		callback(0)
		return 1
	})
	vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
	vi.unstubAllGlobals()
})

function getCell(key: string) {
	const cell = document.querySelector(`[data-cell-key="${key}"]`)
	if (!cell) throw new Error(`No cell ${key}`)
	return cell
}

describe('cell edit discoverability', () => {
	it('shows an edit hint on the first focused cell and hides it once editing begins', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		render(<GridHarness spies={spies} />)

		expect(screen.queryByTestId('grid-edit-hint')).toBeNull()

		await user.click(getCell('0:1'))
		const hint = screen.getByTestId('grid-edit-hint')
		expect(hint).toHaveTextContent(/Double-click or press/i)
		expect(hint).toHaveTextContent(/to edit/i)

		await user.dblClick(getCell('0:1'))
		expect(screen.queryByTestId('grid-edit-hint')).toBeNull()
	})

	it('states missing primary key before editing and blocks opening the cell editor', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const noPkColumns: ColumnDefinition[] = [
			{ name: 'name', type: 'text', nullable: false, primaryKey: false },
			{ name: 'email', type: 'text', nullable: true, primaryKey: false }
		]
		const rows = [{ name: 'Ada', email: 'ada@example.com' }]
		render(<GridHarness spies={spies} columns={noPkColumns} rows={rows} />)

		expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true')

		await user.click(getCell('0:0'))
		expect(screen.getByTestId('grid-edit-hint')).toHaveTextContent(
			'Read-only: table has no primary key'
		)

		await user.dblClick(getCell('0:0'))
		expect(screen.queryByRole('textbox')).toBeNull()
		expect(spies.onCellEdit).not.toHaveBeenCalled()
		expect(spies.onNotify).toHaveBeenCalledWith({
			level: 'info',
			message: 'Read-only: table has no primary key'
		})
	})
})
