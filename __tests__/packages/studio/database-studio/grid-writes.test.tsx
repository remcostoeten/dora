import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataMutation } from '@studio/core/data-provider'
import { usePendingEdits } from '@studio/core/pending-edits'
import { putTableSnapshot, readTableSnapshot } from '@studio/core/workspace-store'
import { useDatabaseStudioEdits } from '@studio/features/database-studio/hooks/use-database-studio-edits'
import { useDatabaseStudioRowActions } from '@studio/features/database-studio/hooks/use-database-studio-row-actions'
import type { ColumnDefinition, TableData } from '@studio/features/database-studio/types'

type Call = {
	method: string
	args: unknown[]
	succeed: (affectedRows?: number) => Promise<void>
	fail: (message?: string) => Promise<void>
}

const backend = vi.hoisted(() => ({ adapter: {} }))

vi.mock('@studio/core/data-provider/context', async (importOriginal) => ({
	...(await importOriginal<typeof import('@studio/core/data-provider/context')>()),
	useAdapter: () => backend.adapter
}))

const TABLE = 'public.people'
const COLUMNS: ColumnDefinition[] = [
	{ name: 'id', type: 'int', nullable: false, primaryKey: true },
	{ name: 'name', type: 'text', nullable: false, primaryKey: false }
]

let calls: Call[] = []
let connectionCount = 0

function recordCalls(method: string) {
	return (...args: unknown[]) =>
		new Promise((resolve) => {
			calls.push({
				method,
				args,
				succeed: (affected_rows = 1) =>
					act(async () =>
						resolve({ ok: true, data: { success: true, affected_rows, message: null } })
					),
				fail: (error = 'constraint violation') =>
					act(async () => resolve({ ok: false, error }))
			})
		})
}

function createPage(names: string[], firstId = 1): TableData {
	return {
		columns: COLUMNS,
		rows: names.map((name, index) => ({ id: firstId + index, name })),
		totalCount: 10,
		executionTime: 1
	}
}

function renderGrid(names = ['Ada', 'Bob', 'Cyd']) {
	connectionCount += 1
	const connectionId = `grid-writes-${connectionCount}`
	const queryClient = new QueryClient()
	const spies = {
		loadTableData: vi.fn(),
		trackCellMutation: vi.fn(),
		trackBatchCellMutation: vi.fn(),
		trackRowDeletion: vi.fn(),
		notifyPartialDelete: vi.fn(),
		notifyActionFailure: vi.fn()
	}

	function useGrid({ view }: { view: string }) {
		const mutations = useDataMutation()
		const pending = usePendingEdits(connectionId)
		const [tableData, setTableData] = useState<TableData | null>(() => createPage(names))
		const table = {
			activeConnectionId: connectionId,
			tableId: TABLE,
			tableRefName: TABLE,
			tableData,
			setTableData,
			notifyMissingPrimaryKey: vi.fn(),
			notifyActionFailure: spies.notifyActionFailure
		}
		const edits = useDatabaseStudioEdits({
			...table,
			...pending,
			...mutations,
			setIsApplyingEdits: vi.fn(),
			loadTableData: spies.loadTableData,
			trackCellMutation: spies.trackCellMutation,
			trackBatchCellMutation: spies.trackBatchCellMutation
		})
		const rowActions = useDatabaseStudioRowActions({
			...table,
			...mutations,
			viewSignature: view,
			getEditsForTable: pending.getEditsForTable,
			settingsConfirmBeforeDelete: false,
			onLoadTableData: spies.loadTableData,
			trackRowDeletion: spies.trackRowDeletion,
			notifyPartialDelete: spies.notifyPartialDelete,
			setSelectedRows: vi.fn(),
			setShowDeleteConfirmDialog: vi.fn(),
			setPendingSingleDeleteRow: vi.fn(),
			setDraftRow: vi.fn(),
			setDraftInsertIndex: vi.fn(),
			setEditingRowState: vi.fn(),
			setDuplicateInitialData: vi.fn(),
			setAddDialogMode: vi.fn(),
			setShowAddDialog: vi.fn(),
			setSelectedRowForDetail: vi.fn(),
			setShowRowDetail: vi.fn(),
			notifyPrimaryKeyNotGenerated: vi.fn(),
			onRowsAdded: vi.fn()
		})
		return { tableData, setTableData, pending, edits, rowActions }
	}

	function wrapper({ children }: { children: ReactNode }) {
		return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
	}

	const { result, rerender } = renderHook(useGrid, {
		wrapper,
		initialProps: { view: 'page-1' }
	})

	return {
		connectionId,
		spies,
		edit: (rowIndex: number, column: string, value: unknown) =>
			act(async () => {
				void result.current.edits.handleCellEdit(rowIndex, column, value)
			}),
		editMany: (values: string[]) =>
			act(async () => {
				void result.current.edits.handleCellsEdit(
					values.map((value, rowIndex) => ({ rowIndex, columnName: 'name', value }))
				)
			}),
		apply: () =>
			act(async () => {
				void result.current.edits.handleApplyPendingEdits()
			}),
		remove: (rowIndexes: number[]) =>
			act(async () => result.current.rowActions.deleteRowIndexes(rowIndexes)),
		stageFromHere: () => act(async () => result.current.pending.setDryEditMode(true)),
		load: (page: TableData, view = 'page-1') => {
			rerender({ view })
			return act(async () => result.current.setTableData(page))
		},
		getRows: () => result.current.tableData?.rows.map((row) => [row.id, row.name]),
		getTotal: () => result.current.tableData?.totalCount,
		getStaged: () =>
			result.current.pending
				.getEditsForTable(TABLE)
				.map((edit) => [
					edit.primaryKeyValue,
					edit.columnName,
					edit.oldValue,
					edit.newValue
				])
	}
}

function getWrites() {
	return calls.map((call) => call.args.slice(3))
}

beforeEach(() => {
	calls = []
	backend.adapter = {
		updateCell: recordCalls('updateCell'),
		updateCells: recordCalls('updateCells'),
		deleteRows: recordCalls('deleteRows')
	}
})

// A delete schedules a schema refresh 150 ms later, which needs the window of this test file.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 200)))

describe('grid writes', () => {
	it('rolls back the first of two overlapping edits and keeps the undo of the second', async () => {
		const grid = renderGrid()
		await grid.edit(0, 'name', 'Ann')
		await grid.edit(1, 'name', 'Ben')
		expect(calls).toHaveLength(2)

		await calls[0].fail()
		await calls[1].succeed()

		expect(grid.getRows()).toEqual([
			[1, 'Ada'],
			[2, 'Ben'],
			[3, 'Cyd']
		])
		expect(grid.spies.notifyActionFailure).toHaveBeenCalledOnce()
		expect(grid.spies.trackCellMutation.mock.calls).toEqual([
			[grid.connectionId, TABLE, 'id', 2, 'name', 'Bob', 'Ben']
		])
	})

	it('goes back to the stored value when two edits of one cell both fail', async () => {
		const grid = renderGrid(['A'])
		await grid.edit(0, 'name', 'B')
		await grid.edit(0, 'name', 'C')
		expect(calls).toHaveLength(1)

		await calls[0].fail()
		expect(grid.getRows()).toEqual([[1, 'C']])
		await calls[1].fail()
		expect(grid.getRows()).toEqual([[1, 'A']])
	})

	it('carries only saved values over to the stored page', async () => {
		const grid = renderGrid()
		putTableSnapshot({
			...createPage(['Ada', 'Bob', 'Cyd']),
			connectionId: grid.connectionId,
			tableId: TABLE,
			visibleColumns: ['id', 'name'],
			offset: 0,
			limit: 50,
			fetchedAt: 0
		})
		function readStoredName() {
			return readTableSnapshot(grid.connectionId, TABLE)?.rows[0].name
		}

		await grid.edit(0, 'name', 'Ann')
		expect(readStoredName()).toBe('Ada')
		await calls[0].succeed()
		expect(readStoredName()).toBe('Ann')
	})

	it('leaves another page alone when a delete fails late, and restores its own', async () => {
		const grid = renderGrid()
		await grid.remove([1])
		expect(grid.getTotal()).toBe(9)
		await calls[0].fail()
		expect(grid.getRows()?.map(([id]) => id)).toEqual([1, 2, 3])
		expect(grid.getTotal()).toBe(10)

		await grid.remove([0])
		await grid.load(createPage(['Dee', 'Eve'], 4), 'page-2')
		await calls[1].fail()
		expect(grid.getRows()?.map(([id]) => id)).toEqual([4, 5])
		expect(grid.getTotal()).toBe(10)
	})

	it('offers no undo for a delete that found some rows already gone', async () => {
		const grid = renderGrid()
		await grid.remove([0, 1])
		await calls[0].succeed(1)

		expect(grid.getRows()?.map(([id]) => id)).toEqual([3])
		expect(grid.spies.trackRowDeletion).not.toHaveBeenCalled()
		expect(grid.spies.notifyActionFailure).not.toHaveBeenCalled()
		expect(grid.spies.notifyPartialDelete).toHaveBeenCalledWith(1, 2)
		expect(grid.spies.loadTableData).toHaveBeenCalledOnce()
	})

	it('reads the rows back when a batch fails, because part of it can be saved', async () => {
		const grid = renderGrid()
		await grid.editMany(['Ann', 'Ben'])
		await calls[0].fail('1 of 2 writes went through.')

		expect(grid.getRows()?.map(([, name]) => name)).toEqual(['Ada', 'Bob', 'Cyd'])
		expect(grid.spies.trackBatchCellMutation).not.toHaveBeenCalled()
		expect(grid.spies.loadTableData).toHaveBeenCalledOnce()
	})

	it('never touches the row that already has the new key', async () => {
		const grid = renderGrid()
		await grid.edit(0, 'id', '2')
		await grid.load(createPage(['Ada', 'Bob', 'Cyd']))
		await calls[0].fail('duplicate key')

		expect(grid.getRows()).toEqual([
			[1, 'Ada'],
			[2, 'Bob'],
			[3, 'Cyd']
		])
	})
})

describe('applying staged edits', () => {
	it('writes to the original row when a staged key belongs to another one', async () => {
		const grid = renderGrid()
		await grid.stageFromHere()
		await grid.edit(0, 'id', '2')
		await grid.edit(0, 'name', 'Ann')
		await grid.apply()
		expect(getWrites()).toEqual([[1, 'name', 'Ann']])

		await calls[0].succeed()
		expect(getWrites()[1]).toEqual([1, 'id', 2])
		await calls[1].fail('duplicate key')

		expect(grid.getRows()).toEqual([
			[1, 'Ann'],
			[2, 'Bob'],
			[3, 'Cyd']
		])
		expect(grid.getStaged()).toEqual([[1, 'id', 1, 2]])
	})

	it('moves the edits that failed to the new key of their row', async () => {
		const grid = renderGrid()
		await grid.stageFromHere()
		await grid.edit(0, 'name', 'Ann')
		await grid.edit(0, 'id', '7')
		await grid.apply()
		await calls[0].fail()
		await calls[1].succeed()

		expect(grid.getRows()?.[0]).toEqual([7, 'Ada'])
		expect(grid.getStaged()).toEqual([[7, 'name', 'Ada', 'Ann']])
	})

	it('keeps an edit that was staged while the earlier one was being saved', async () => {
		const grid = renderGrid()
		await grid.stageFromHere()
		await grid.edit(0, 'name', 'B')
		await grid.apply()
		await grid.edit(0, 'name', 'C')
		await calls[0].succeed()

		expect(grid.getRows()?.[0]).toEqual([1, 'C'])
		expect(grid.getStaged()).toEqual([[1, 'name', 'B', 'C']])
	})
})
