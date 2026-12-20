import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { SqlResults } from '@/features/sql-console/components/sql-results'
import { TooltipProvider } from '@/shared/ui/tooltip'
import * as dataProviderModule from '@/core/data-provider'
import * as settingsModule from '@/core/settings'

describe('SqlResults', function () {
	const updateCellMutate = vi.fn()
	const deleteRowsMutate = vi.fn()

	beforeEach(function () {
		vi.clearAllMocks()

		vi.spyOn(dataProviderModule, 'useDataMutation').mockReturnValue({
			updateCell: {
				mutate: updateCellMutate,
				mutateAsync: vi.fn(function (payload) {
					updateCellMutate(payload)
					return Promise.resolve(undefined)
				})
			},
			deleteRows: {
				mutate: deleteRowsMutate
			}
		} as any)

		vi.spyOn(settingsModule, 'useSettings').mockReturnValue({
			settings: {
				confirmBeforeDelete: true
			}
		} as any)
	})

	it('renders every row of a small result that is backed by a row source', async function () {
		const rows = [
			{ id: 1, name: 'Alice' },
			{ id: 2, name: 'Bob' }
		]
		const result = {
			columns: ['id', 'name'],
			rows,
			rowCount: 2,
			executionTime: 5,
			queryType: 'SELECT',
			rowSource: { rows: vi.fn(() => Promise.resolve(rows)) }
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(await screen.findByText('Alice')).toBeInTheDocument()
		expect(screen.getByText('Bob')).toBeInTheDocument()
	})

	it('updates the filtered row instead of the unfiltered row at the same index', async function () {
		const result = {
			columns: ['id', 'name'],
			rows: [
				{ id: 1, name: 'Alice' },
				{ id: 2, name: 'Bob' }
			],
			rowCount: 2,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						connectionId='conn-1'
						showFilter
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		fireEvent.change(await screen.findByPlaceholderText('Filter results...'), {
			target: { value: 'Bob' }
		})

		fireEvent.doubleClick(screen.getByText('Bob'))

		const input = screen
			.getAllByDisplayValue('Bob')
			.find((element) => element.getAttribute('placeholder') !== 'Filter results...')

		expect(input).toBeTruthy()
		if (!input) {
			throw new Error('Expected inline editor input to be rendered')
		}

		fireEvent.change(input, { target: { value: 'Bobby' } })
		fireEvent.keyDown(input, { key: 'Enter' })

		expect(updateCellMutate).toHaveBeenCalledTimes(1)
		expect(updateCellMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				connectionId: 'conn-1',
				tableName: 'users',
				primaryKeyColumn: 'id',
				primaryKeyValue: 2,
				columnName: 'name',
				newValue: 'Bobby'
			})
		)
	})

	it('keeps the typed value when saving a cell fails', async function () {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const mutateAsync = vi.fn(() => Promise.reject(new Error('constraint failed')))
		vi.spyOn(dataProviderModule, 'useDataMutation').mockReturnValue({
			updateCell: { mutateAsync },
			deleteRows: { mutate: deleteRowsMutate }
		} as any)
		const result = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						connectionId='conn-1'
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		fireEvent.doubleClick(await screen.findByText('Alice'))
		const input = screen.getByDisplayValue('Alice')
		fireEvent.change(input, { target: { value: 'Alicia' } })
		fireEvent.keyDown(input, { key: 'Enter' })
		await act(async () => {})

		expect(mutateAsync).toHaveBeenCalledTimes(1)
		expect(screen.getByDisplayValue('Alicia')).toBeInTheDocument()
	})

	it('keeps the line breaks of a multi-line value', async function () {
		const result = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'one\r\ntwo' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						connectionId='conn-1'
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		fireEvent.doubleClick(await screen.findByText(/one/))
		fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
		expect(screen.queryByRole('textbox')).toBeNull()
		expect(updateCellMutate).not.toHaveBeenCalled()

		fireEvent.doubleClick(screen.getByText(/one/))
		const editor = screen.getByRole('textbox')
		fireEvent.change(editor, { target: { value: 'one\ntwo!' } })
		fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
		expect(updateCellMutate).not.toHaveBeenCalled()
		fireEvent.keyDown(editor, { key: 'Enter' })
		await act(async () => {})

		expect(updateCellMutate).toHaveBeenCalledTimes(1)
		expect(updateCellMutate).toHaveBeenCalledWith(
			expect.objectContaining({ columnName: 'name', newValue: 'one\r\ntwo!' })
		)
	})
})
