import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DataSeederDialog } from '@studio/features/database-studio/data-seeder-dialog'
import type { ImportRequest } from '@studio/features/database-studio/utils/row-import'

describe('DataSeederDialog', () => {
	it('sends exactly the requested number of rows and refuses counts out of range', async () => {
		const user = userEvent.setup()
		const onOpenChange = vi.fn()
		const onImport = vi.fn(async ({ total }: ImportRequest) => ({
			saved: total,
			failed: 0,
			unknown: 0,
			notAttempted: 0,
			wasCancelled: false,
			errors: [],
			errorCount: 0
		}))
		render(
			<DataSeederDialog
				open
				onOpenChange={onOpenChange}
				tableName='users'
				columns={[{ name: 'email', type: 'text', nullable: false, primaryKey: false }]}
				loadReferencedValues={async () => []}
				onImport={onImport}
			/>
		)
		const rowCount = screen.getByLabelText('Row Count')
		const submit = screen.getByRole('button', { name: /^Generate/ })

		for (const refused of ['0', '1500']) {
			await user.clear(rowCount)
			await user.type(rowCount, refused)
			expect(submit).toBeDisabled()
		}

		await user.clear(rowCount)
		await user.type(rowCount, '3')
		await user.click(submit)

		await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
		expect(onImport.mock.calls[0][0].total).toBe(3)
		expect(onImport.mock.calls[0][0].readRows(0, 100)).toHaveLength(3)
	})

	it('can be closed while a cancelled run waits for the last write', async () => {
		const user = userEvent.setup()
		const onOpenChange = vi.fn()
		render(
			<DataSeederDialog
				open
				onOpenChange={onOpenChange}
				tableName='users'
				columns={[{ name: 'email', type: 'text', nullable: false, primaryKey: false }]}
				loadReferencedValues={async () => []}
				onImport={() => new Promise(() => {})}
			/>
		)
		await user.click(screen.getByRole('button', { name: /^Generate/ }))
		await screen.findByRole('progressbar')
		await user.click(screen.getByRole('button', { name: 'Cancel' }))
		expect(onOpenChange).not.toHaveBeenCalled()

		const dialogFooterClose = screen
			.getAllByRole('button', { name: 'Close' })
			.find((button) => button.textContent === 'Close' && !button.querySelector('svg'))
		if (!dialogFooterClose) throw new Error('No Close button')
		await user.click(dialogFooterClose)
		expect(onOpenChange).toHaveBeenCalledWith(false)
	})
})
