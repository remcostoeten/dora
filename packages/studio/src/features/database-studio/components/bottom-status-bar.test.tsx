import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BottomStatusBar } from './bottom-status-bar'

const BASE_PROPS = {
	pagination: { limit: 50, offset: 0 },
	onPaginationChange: vi.fn(),
	rowCount: 10,
	totalCount: 10,
	executionTime: 12
}

describe('BottomStatusBar', () => {
	it('displays read-only reason before the user tries to edit', () => {
		render(
			<BottomStatusBar
				{...BASE_PROPS}
				readOnlyReason='Read-only: table has no primary key'
				editStatus={{ state: 'idle' }}
			/>
		)

		expect(screen.getByTestId('status-readonly-reason')).toHaveTextContent(
			'Read-only: table has no primary key'
		)
		expect(screen.queryByTestId('status-edit-state')).toBeNull()
	})

	it('displays saving, saved, failed, and staged states in the status bar', () => {
		const { rerender } = render(
			<BottomStatusBar {...BASE_PROPS} editStatus={{ state: 'saving' }} />
		)
		expect(screen.getByTestId('status-edit-state')).toHaveTextContent('Saving…')

		rerender(<BottomStatusBar {...BASE_PROPS} editStatus={{ state: 'saved', count: 1 }} />)
		expect(screen.getByTestId('status-edit-state')).toHaveTextContent('Saved')

		rerender(
			<BottomStatusBar
				{...BASE_PROPS}
				editStatus={{ state: 'failed', message: 'constraint error', stagedCount: 2 }}
			/>
		)
		expect(screen.getByTestId('status-edit-state')).toHaveTextContent('Save failed · 2 staged')

		rerender(<BottomStatusBar {...BASE_PROPS} editStatus={{ state: 'staged', count: 3 }} />)
		expect(screen.getByTestId('status-edit-state')).toHaveTextContent('3 edits staged')
	})
})
