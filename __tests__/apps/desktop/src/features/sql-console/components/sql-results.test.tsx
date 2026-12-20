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

	it('shows a running state instead of No results yet while the first query is executing', function () {
		const onCancel = vi.fn()
		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={null}
						isExecuting
						onCancel={onCancel}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(screen.getByText('Running query...')).toBeInTheDocument()
		expect(screen.queryByText('No results yet')).not.toBeInTheDocument()
		expect(screen.queryByText('Success')).not.toBeInTheDocument()

		fireEvent.click(screen.getByRole('button', { name: /cancel query/i }))
		expect(onCancel).toHaveBeenCalledTimes(1)
	})

	it('keeps previous results visible while re-running and surfaces a slow-query banner past 30s', async function () {
		const onCancel = vi.fn()
		const previousResult = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 12,
			queryType: 'SELECT'
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={previousResult}
						isExecuting
						isSlowQuery
						onCancel={onCancel}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(await screen.findByText('Alice')).toBeInTheDocument()
		expect(screen.getByText('Still running (30s+)...')).toBeInTheDocument()
		expect(screen.getByText(/Still running after 30s/i)).toBeInTheDocument()
		expect(screen.queryByText('Success')).not.toBeInTheDocument()

		fireEvent.click(screen.getAllByRole('button', { name: /^cancel$/i })[0])
		expect(onCancel).toHaveBeenCalledTimes(1)
	})

	it('renders a cancelled query neutrally without Success or Fix with AI', function () {
		const cancelledResult = {
			columns: [],
			rows: [],
			rowCount: 0,
			executionTime: 0,
			cancelled: true,
			queryType: 'OTHER'
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={cancelledResult}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						query='SELECT pg_sleep(60)'
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(screen.getByText('Cancelled')).toBeInTheDocument()
		expect(screen.getByText('Query cancelled.')).toBeInTheDocument()
		expect(screen.queryByText('Success')).not.toBeInTheDocument()
		expect(screen.queryByRole('button', { name: /fix with ai/i })).not.toBeInTheDocument()
	})

	it('distinguishes 0-row SELECT results from DML statements with 0 affected rows', function () {
		const emptySelect = {
			columns: ['id'],
			rows: [],
			rowCount: 0,
			executionTime: 4,
			queryType: 'SELECT'
		} as any

		const { rerender } = render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={emptySelect}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(screen.getByText('Query returned 0 rows.')).toBeInTheDocument()

		const zeroAffectedUpdate = {
			columns: [],
			rows: [],
			rowCount: 0,
			affectedRows: 0,
			executionTime: 4,
			queryType: 'UPDATE'
		} as any

		rerender(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						result={zeroAffectedUpdate}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(
			screen.getByText('Statement executed successfully. 0 rows affected.')
		).toBeInTheDocument()
	})
})
