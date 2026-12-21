import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TableList } from '@studio/features/sidebar/components/table-list'
import type { TableItem } from '@studio/features/sidebar/types'

const TABLE: TableItem = { id: 'public.orders', name: 'orders', rowCount: 3, type: 'table' }

async function startRename() {
	const onRename = vi.fn()
	const user = userEvent.setup()
	render(<TableList tables={[TABLE]} onTableRename={onRename} />)
	await openRename(user)
	return { onRename, user }
}

async function openRename(user: ReturnType<typeof userEvent.setup>) {
	await user.hover(screen.getByRole('treeitem'))
	await user.click(screen.getByRole('button', { name: 'Open actions for orders' }))
	await user.click(await screen.findByRole('menuitem', { name: /Edit name/ }))
	const input = await screen.findByRole<HTMLInputElement>('textbox')
	await waitFor(() => expect(document.activeElement).toBe(input))
	return input
}

// The row swaps the menu trigger for a plain button when the exit animation ends, which drops a click in progress.
async function waitForMenuToClose() {
	await waitFor(() =>
		expect(
			screen
				.getByRole('button', { name: 'Open actions for orders' })
				.hasAttribute('aria-haspopup')
		).toBe(false)
	)
}

describe('renaming a table from the actions menu', () => {
	it('does not save when Cancel is clicked, and forgets the typed name', async () => {
		const { onRename, user } = await startRename()
		await user.keyboard('_old')
		expect(screen.getByRole('textbox')).toHaveProperty('value', 'orders_old')
		await user.click(screen.getByRole('button', { name: 'Cancel renaming orders' }))
		expect(screen.queryByRole('textbox')).toBeNull()
		expect(onRename).not.toHaveBeenCalled()
		await waitForMenuToClose()
		expect((await openRename(user)).value).toBe('orders')
	})

	it('saves once when Save is clicked', async () => {
		const { onRename, user } = await startRename()
		await user.keyboard('_old')
		await user.click(screen.getByRole('button', { name: 'Save table name for orders' }))
		expect(onRename).toHaveBeenCalledExactlyOnceWith('public.orders', 'orders_old')
	})

	it('saves when focus leaves the row', async () => {
		const { onRename, user } = await startRename()
		await user.keyboard('_old')
		await user.click(document.body)
		expect(onRename).toHaveBeenCalledExactlyOnceWith('public.orders', 'orders_old')
	})
})
