import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TableList } from '@studio/features/sidebar/components/table-list'
import type { TableItem } from '@studio/features/sidebar/types'

const TABLE: TableItem = { id: 'public.orders', name: 'orders', rowCount: 3, type: 'table' }

async function openMenu(canAlterTables = true) {
	const onAction = vi.fn()
	render(
		<TableList tables={[TABLE]} canAlterTables={canAlterTables} onRightClickAction={onAction} />
	)
	fireEvent.contextMenu(screen.getByRole('treeitem'))
	await screen.findByRole('menu')
	return { onAction, user: userEvent.setup() }
}

describe('table menu keys', () => {
	it.each([
		['v', 'view-table'],
		['o', 'open-in-sql-console'],
		['dt', 'duplicate-table'],
		['i', 'view-info'],
		['c', 'copy-name'],
		['a', 'delete-table']
	])('%s runs %s and closes the menu', async (keys, action) => {
		const { onAction, user } = await openMenu()
		await user.keyboard(keys)
		expect(onAction).toHaveBeenCalledExactlyOnceWith(action, TABLE.id)
		await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
	})

	it('e starts renaming without typing the letter', async () => {
		const { user } = await openMenu()
		await user.keyboard('e')
		expect(await screen.findByRole('textbox')).toHaveProperty('value', 'orders')
	})

	it('d alone waits, and a different letter still works after it', async () => {
		const { onAction, user } = await openMenu()
		await user.keyboard('d')
		expect(onAction).not.toHaveBeenCalled()
		await user.keyboard('v')
		expect(onAction).toHaveBeenCalledExactlyOnceWith('view-table', TABLE.id)
	})

	it('ignores write keys on a read-only connection', async () => {
		const { onAction, user } = await openMenu(false)
		await user.keyboard('adt')
		expect(onAction).not.toHaveBeenCalled()
		expect(screen.getByRole('menu')).toBeTruthy()
	})
})
