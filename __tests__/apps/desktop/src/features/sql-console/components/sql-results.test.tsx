import { buildMockAdapter } from '@studio/core/data-provider/adapters/mock'
import type { AdapterResult, PostgresRelation } from '@studio/core/data-provider/types'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { SqlResults } from '@/features/sql-console/components/sql-results'
import { TooltipProvider } from '@/shared/ui/tooltip'
import * as dataProviderModule from '@/core/data-provider'
import * as settingsModule from '@/core/settings'

const schemaTables = [
	{
		name: 'users',
		type: 'table' as const,
		rowCount: 2,
		columns: [
			{ name: 'id', type: 'integer', primaryKey: true },
			{ name: 'name', type: 'text' }
		]
	}
]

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
					return Promise.resolve({ success: true, affected_rows: 1 })
				})
			},
			deleteRows: {
				mutateAsync: deleteRowsMutate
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
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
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
		expect(screen.getByText('Bob')).toBeInTheDocument()
	})

	it('updates the filtered row in place instead of the unfiltered row at the same index', async function () {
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
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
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

		await act(async () => {})
		expect(screen.getByText('Bobby')).toBeInTheDocument()
	})

	it('keeps the typed value and rolls back the cell when saving fails', async function () {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const mutateAsync = vi.fn(() => Promise.reject(new Error('constraint failed')))
		vi.spyOn(dataProviderModule, 'useDataMutation').mockReturnValue({
			updateCell: { mutateAsync },
			deleteRows: { mutateAsync: deleteRowsMutate }
		} as any)
		const result = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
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
		const reopened = screen.getByDisplayValue('Alicia')
		expect(reopened).toBeInTheDocument()

		fireEvent.keyDown(reopened, { key: 'Escape' })
		expect(screen.getByText('Alice')).toBeInTheDocument()
		expect(screen.queryByText('Alicia')).toBeNull()
	})

	it('rolls back an optimistic cell edit when the mutation hook rejects', async function () {
		const mutateAsync = vi.fn(() => Promise.reject(new Error('No matching row found')))
		vi.spyOn(dataProviderModule, 'useDataMutation').mockReturnValue({
			updateCell: { mutateAsync },
			deleteRows: { mutateAsync: deleteRowsMutate }
		} as any)
		const result = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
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

		const reopened = screen.getByDisplayValue('Alicia')
		fireEvent.keyDown(reopened, { key: 'Escape' })
		expect(screen.getByText('Alice')).toBeInTheDocument()
	})

	it('keeps computed columns and non-plain SELECT results read-only', async function () {
		const computedResult = {
			columns: ['id', 'name', 'upper_name'],
			rows: [{ id: 1, name: 'Alice', upper_name: 'ALICE' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name, UPPER(name) AS upper_name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false },
				{ name: 'upper_name', primaryKey: false }
			]
		} as any

		const { rerender } = render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={computedResult}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						connectionId='conn-1'
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		const key = await screen.findByTitle(/Primary keys are read-only/)
		fireEvent.doubleClick(key)
		expect(screen.queryByDisplayValue('1')).toBeNull()
		fireEvent.doubleClick(await screen.findByText('ALICE'))
		expect(screen.queryByDisplayValue('ALICE')).toBeNull()

		fireEvent.doubleClick(screen.getByText('Alice'))
		expect(screen.getByDisplayValue('Alice')).toBeInTheDocument()

		const distinctResult = {
			...computedResult,
			resultId: 'distinct-1',
			executedQuery: 'SELECT DISTINCT id, name, UPPER(name) AS upper_name FROM users'
		}

		rerender(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={distinctResult}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						connectionId='conn-1'
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		fireEvent.doubleClick(await screen.findByText('Alice'))
		expect(screen.queryByDisplayValue('Alice')).toBeNull()
	})

	it('waits for one relation lookup before opening a Postgres editor', async () => {
		const result = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 1,
			queryType: 'SELECT' as const,
			executedQuery: 'SELECT * FROM users'
		}
		let finish!: (result: AdapterResult<PostgresRelation>) => void
		const pending = new Promise<AdapterResult<PostgresRelation>>((resolve) => {
			finish = resolve
		})
		const lookup = vi.fn(() => pending)
		const adapter = buildMockAdapter()
		const hook = vi
			.spyOn(dataProviderModule, 'useAdapter')
			.mockReturnValue({ ...adapter, resolvePostgresRelation: lookup })
		try {
			render(
				<TooltipProvider>
					<dataProviderModule.DataProvider forceMock>
						<SqlResults
							result={result}
							schemaTables={[{ ...schemaTables[0], schema: 'public' }]}
							databaseType='postgres'
							connectionId='conn-1'
							viewMode='table'
							onViewModeChange={vi.fn()}
							onExport={vi.fn()}
							chartConfig={null}
							onChartConfigChange={vi.fn()}
						/>
					</dataProviderModule.DataProvider>
				</TooltipProvider>
			)
			const cell = await screen.findByText('Alice')
			expect(lookup).not.toHaveBeenCalled()
			fireEvent.doubleClick(cell)
			expect(screen.queryByDisplayValue('Alice')).toBeNull()
			expect(lookup).toHaveBeenCalledWith('conn-1', '"users"')
			await act(async () => {
				finish({ ok: true, data: ['public', 'users', 'r', false] })
			})
			fireEvent.keyDown(await screen.findByDisplayValue('Alice'), { key: 'Escape' })
			fireEvent.doubleClick(screen.getByText('Alice'))
			expect(await screen.findByDisplayValue('Alice')).toBeInTheDocument()
			expect(lookup).toHaveBeenCalledTimes(1)
		} finally {
			hook.mockRestore()
		}
	})

	it('patches edits via onPatchResult without re-running the query', async function () {
		const onPatchResult = vi.fn()
		const result = {
			resultId: 'res-1',
			connectionId: 'conn-1',
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						connectionId='conn-1'
						tabId='tab-1'
						onPatchResult={onPatchResult}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		fireEvent.doubleClick(await screen.findByText('Alice'))
		const input = screen.getByDisplayValue('Alice')
		fireEvent.change(input, { target: { value: 'Alicia' } })
		fireEvent.keyDown(input, { key: 'Enter' })
		await act(async () => {})

		expect(onPatchResult).toHaveBeenCalledTimes(1)
		expect(onPatchResult).toHaveBeenCalledWith('tab-1', result, expect.any(Function))
		const updater = onPatchResult.mock.calls[0][2]
		const patched = updater(result)
		expect(patched.rows[0].name).toBe('Alicia')
	})

	it('keeps the line breaks of a multi-line value', async function () {
		const result = {
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'one\r\ntwo' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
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

	it('rolls back a failed row delete when the mutation hook rejects', async function () {
		vi.spyOn(settingsModule, 'useSettings').mockReturnValue({
			settings: {
				confirmBeforeDelete: false
			}
		} as any)

		let rejectDelete!: (error: Error) => void
		const deleteMutate = vi.fn(
			() =>
				new Promise<void>((_, reject) => {
					rejectDelete = reject
				})
		)
		vi.spyOn(dataProviderModule, 'useDataMutation').mockReturnValue({
			updateCell: { mutateAsync: vi.fn() },
			deleteRows: { mutateAsync: deleteMutate }
		} as any)

		let publish!: (rows: { id: number; name: string }[]) => void
		const page = new Promise<{ id: number; name: string }[]>((resolve) => {
			publish = resolve
		})
		const result = {
			rowSource: { rows: () => page },
			resultId: 'res-del-1',
			connectionId: 'conn-1',
			columns: ['id', 'name'],
			rows: [
				{ id: 1, name: 'Alice' },
				{ id: 2, name: 'Bob' }
			],
			rowCount: 3,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						connectionId='conn-1'
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		const aliceCell = await screen.findByText('Alice')
		fireEvent.contextMenu(aliceCell)
		const deleteItem = await screen.findByText('Delete Row')
		fireEvent.click(deleteItem)

		expect(deleteMutate).toHaveBeenCalledWith(
			expect.objectContaining({
				connectionId: 'conn-1',
				tableName: 'users',
				primaryKeyColumn: 'id',
				primaryKeyValues: [1]
			})
		)
		expect(screen.queryByText('Alice')).toBeNull()
		expect(screen.getByText('Bob')).toBeInTheDocument()
		await act(async () => {
			publish([
				{ id: 1, name: 'Alice' },
				{ id: 2, name: 'Bob' },
				{ id: 3, name: 'Carol' }
			])
		})
		expect(await screen.findByText('Carol')).toBeInTheDocument()
		expect(screen.queryByText('Alice')).toBeNull()
		await act(async () => {
			rejectDelete(new Error('Referenced by foreign key'))
		})
		expect(await screen.findByText('Alice')).toBeInTheDocument()
		expect(screen.getByText('Bob')).toBeInTheDocument()
	})

	it('rolls back a failed cell edit on the original tab after switching to another tab', async function () {
		let rejectEdit!: (err: Error) => void
		const mutateAsync = vi.fn(
			() =>
				new Promise((_resolve, reject) => {
					rejectEdit = reject
				})
		)
		vi.spyOn(dataProviderModule, 'useDataMutation').mockReturnValue({
			updateCell: { mutateAsync },
			deleteRows: { mutateAsync: deleteRowsMutate }
		} as any)

		const tab1Result = {
			resultId: 'res-tab-1',
			connectionId: 'conn-1',
			columns: ['id', 'name'],
			rows: [{ id: 1, name: 'Alice' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'name', primaryKey: false }
			]
		} as any

		const tab2Result = {
			resultId: 'res-tab-2',
			connectionId: 'conn-1',
			columns: ['id', 'title'],
			rows: [{ id: 10, title: 'Hello' }],
			rowCount: 1,
			executionTime: 5,
			queryType: 'SELECT',
			sourceTable: 'posts',
			executedQuery: 'SELECT id, title FROM posts',
			columnDefinitions: [
				{ name: 'id', primaryKey: true },
				{ name: 'title', primaryKey: false }
			]
		} as any

		let storedTab1 = tab1Result
		const onPatchResult = vi.fn((_tabId, _base, updater) => {
			storedTab1 = updater(storedTab1)
		})

		const { rerender } = render(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={tab1Result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						connectionId='conn-1'
						tabId='tab-1'
						onPatchResult={onPatchResult}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		fireEvent.doubleClick(await screen.findByText('Alice'))
		const input = screen.getByDisplayValue('Alice')
		fireEvent.change(input, { target: { value: 'Alicia' } })
		fireEvent.keyDown(input, { key: 'Enter' })

		expect(storedTab1.rows[0].name).toBe('Alicia')

		// Switch to tab 2 while tab 1's mutation is still in flight
		rerender(
			<TooltipProvider>
				<dataProviderModule.DataProvider forceMock>
					<SqlResults
						schemaTables={schemaTables}
						databaseType='mssql'
						result={tab2Result}
						viewMode='table'
						onViewModeChange={function () {}}
						onExport={function () {}}
						chartConfig={null}
						onChartConfigChange={function () {}}
						connectionId='conn-1'
						tabId='tab-2'
						onPatchResult={onPatchResult}
					/>
				</dataProviderModule.DataProvider>
			</TooltipProvider>
		)

		expect(await screen.findByText('Hello')).toBeInTheDocument()

		await act(async () => {
			rejectEdit(new Error('write failed'))
		})

		expect(onPatchResult).toHaveBeenCalledTimes(2)
		expect(onPatchResult).toHaveBeenLastCalledWith('tab-1', tab1Result, expect.any(Function))
		expect(storedTab1.rows[0].name).toBe('Alice')
	})
})
