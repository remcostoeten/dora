import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NoRowsState } from './empty-states'
import {
	DatabaseStudioNoTablesFound,
	DatabaseStudioTableLoadFailed
} from '../database-studio-empty-states'

describe('Table and database empty/error states', function () {
	it('distinguishes an empty table from a filter with no matching rows', function () {
		const onAddRecord = vi.fn()
		const onClearFilters = vi.fn()

		const { rerender } = render(
			<table>
				<tbody>
					<NoRowsState colSpan={3} onAddRecord={onAddRecord} />
				</tbody>
			</table>
		)

		expect(screen.getByText('This table is empty')).toBeInTheDocument()
		expect(screen.getByText('There are no rows in this table yet.')).toBeInTheDocument()
		fireEvent.click(screen.getByRole('button', { name: /add record/i }))
		expect(onAddRecord).toHaveBeenCalledTimes(1)

		rerender(
			<table>
				<tbody>
					<NoRowsState
						colSpan={3}
						hasActiveFilters
						onClearFilters={onClearFilters}
						onAddRecord={onAddRecord}
					/>
				</tbody>
			</table>
		)

		expect(screen.getByText('No matching rows')).toBeInTheDocument()
		expect(screen.getByText('No rows match the active filters.')).toBeInTheDocument()
		expect(screen.queryByRole('button', { name: /add record/i })).not.toBeInTheDocument()
		fireEvent.click(screen.getByRole('button', { name: /clear filters/i }))
		expect(onClearFilters).toHaveBeenCalledTimes(1)
	})

	it('gives next steps when a database has no tables', function () {
		const onOpenSqlConsole = vi.fn()
		const onRefreshSchema = vi.fn()

		render(
			<DatabaseStudioNoTablesFound
				connectionName='prod-db'
				onOpenSqlConsole={onOpenSqlConsole}
				onRefreshSchema={onRefreshSchema}
			/>
		)

		expect(screen.getByText('No tables found')).toBeInTheDocument()
		fireEvent.click(screen.getByRole('button', { name: /open sql console/i }))
		expect(onOpenSqlConsole).toHaveBeenCalledTimes(1)

		fireEvent.click(screen.getByRole('button', { name: /refresh/i }))
		expect(onRefreshSchema).toHaveBeenCalledTimes(1)
	})

	it('renders an explicit error alert with Retry when loading a table fails', function () {
		const onRetry = vi.fn()

		render(
			<DatabaseStudioTableLoadFailed
				tableName='orders'
				errorMessage='permission denied for table orders'
				onRetry={onRetry}
			/>
		)

		expect(screen.getByRole('alert')).toBeInTheDocument()
		expect(screen.getByText('Failed to load orders')).toBeInTheDocument()
		expect(screen.getByText('permission denied for table orders')).toBeInTheDocument()
		expect(screen.queryByText('No data available')).not.toBeInTheDocument()

		fireEvent.click(screen.getByRole('button', { name: /try again/i }))
		expect(onRetry).toHaveBeenCalledTimes(1)
	})
})
