import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GridHarness, createGridSpies, createPeople } from './grid-harness'

vi.mock('@studio/core/settings', () => ({
	useSettings: () => ({ settings: { privacyMaskData: false } })
}))

beforeEach(() => {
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

describe('cell editor', () => {
	it('stays open with its text when the user clicks inside it', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		render(<GridHarness spies={spies} />)

		await user.dblClick(getCell('0:1'))
		const editor = screen.getByRole('textbox', { name: 'Edit name in row 1' })
		await user.clear(editor)
		await user.type(editor, 'Half')
		await user.click(editor)
		await user.dblClick(editor)

		expect(spies.onCellEdit).not.toHaveBeenCalled()
		expect(editor).toBeInTheDocument()
		expect(editor).toHaveValue('Half')
	})

	it('saves a value after Tab that equals the original of the previous cell', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const rows = [{ id: 1, name: 'Ada', email: 'old@example.com' }, ...createPeople(1)]
		render(<GridHarness spies={spies} rows={rows} />)

		await user.dblClick(getCell('0:1'))
		await user.keyboard('Bob{Tab}Ada{Enter}')

		expect(spies.onCellEdit.mock.calls).toEqual([
			[0, 'name', 'Bob'],
			[0, 'email', 'Ada']
		])
	})

	it('saves on blur in the cell reached with Tab', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		render(<GridHarness spies={spies} />)

		await user.dblClick(getCell('0:1'))
		await user.keyboard('{Tab}new@example.com')
		await new Promise((resolve) => setTimeout(resolve, 300))
		fireEvent.blur(screen.getByRole('textbox', { name: 'Edit email in row 1' }))

		expect(spies.onCellEdit.mock.calls).toEqual([[0, 'email', 'new@example.com']])
	})
})
