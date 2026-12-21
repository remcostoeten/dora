import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GridHarness, PEOPLE_COLUMNS, createGridSpies, createPeople } from './grid-harness'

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
	it('stays on its row when a reload puts the rows in another order', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const [first, second, third] = createPeople(3)
		const { rerender } = render(<GridHarness spies={spies} rows={[first, second, third]} />)

		await user.dblClick(getCell('1:1'))
		await user.keyboard('Hlf{ArrowLeft}{ArrowLeft}')
		rerender(<GridHarness spies={spies} rows={[{ ...first }, { ...third }, { ...second }]} />)

		expect(screen.getByRole('textbox', { name: 'Edit name in row 3' })).toHaveFocus()
		await user.keyboard('a{Enter}')
		expect(spies.onCellEdit.mock.calls).toEqual([[2, 'name', 'Half']])
	})

	it('stays on its row while the key column is hidden', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const [first, second] = createPeople(2)
		const columns = PEOPLE_COLUMNS.filter((column) => !column.primaryKey)
		function renderRows(rows: Record<string, unknown>[]) {
			return (
				<GridHarness
					spies={spies}
					columns={columns}
					primaryKeyColumn='id'
					readOnlyReason={null}
					rows={rows}
				/>
			)
		}
		const { rerender } = render(renderRows([first, second]))

		await user.dblClick(getCell('0:0'))
		await user.keyboard('Ada')
		rerender(renderRows([{ ...second }, { ...first }]))
		await user.keyboard('{Enter}')

		expect(spies.onCellEdit.mock.calls).toEqual([[1, 'name', 'Ada']])
	})

	it('closes without saving when a reload no longer shows its row', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const [first, second, third] = createPeople(3)
		const { rerender } = render(<GridHarness spies={spies} rows={[first, second, third]} />)

		await user.dblClick(getCell('1:1'))
		await user.keyboard('Half')
		rerender(<GridHarness spies={spies} rows={[first, third]} />)

		expect(screen.queryByRole('textbox', { name: /Edit name/ })).toBeNull()
		expect(spies.onCellEdit).not.toHaveBeenCalled()
		expect(spies.onNotify).toHaveBeenCalledWith(
			expect.objectContaining({ message: expect.stringContaining('nothing was saved') })
		)
		expect(spies.onFocusedCellChange).toHaveBeenLastCalledWith(null)
		expect(screen.getByRole('grid')).toHaveFocus()
	})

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

	it('keeps the line breaks of a multi-line value', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const rows = [{ id: 1, name: 'one\ntwo', email: 'a\r\nb' }, ...createPeople(1)]
		render(<GridHarness spies={spies} rows={rows} />)

		await user.dblClick(getCell('0:1'))
		const editor = screen.getByRole('textbox', { name: 'Edit name in row 1' })
		expect(editor).toHaveFocus()
		await user.keyboard('{End}!{Shift>}{Enter}{/Shift}three{Tab}')
		await user.keyboard('{End}!{Enter}')

		expect(spies.onCellEdit.mock.calls).toEqual([
			[0, 'name', 'one\ntwo!\nthree'],
			[0, 'email', 'a\r\nb!']
		])
		expect(screen.queryByRole('textbox')).toBeNull()
		expect(screen.getByRole('grid')).toHaveFocus()
	})

	it('never writes an untouched or cancelled multi-line value', async () => {
		const user = userEvent.setup()
		const spies = createGridSpies()
		const rows = [{ id: 1, name: 'one\r\ntwo\nthree', email: 'a\r\nb' }]
		render(<GridHarness spies={spies} rows={rows} />)

		await user.dblClick(getCell('0:1'))
		await user.keyboard('{Tab}{Enter}')
		await user.dblClick(getCell('0:1'))
		await user.keyboard('{End}x{Escape}')
		await user.dblClick(getCell('0:2'))
		await new Promise((resolve) => setTimeout(resolve, 300))
		fireEvent.blur(screen.getByRole('textbox', { name: 'Edit email in row 1' }))

		expect(screen.queryByRole('textbox')).toBeNull()
		expect(spies.onCellEdit).not.toHaveBeenCalled()
	})
})
