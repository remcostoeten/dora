import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDataMutation } from '@studio/core/data-provider'
import {
	putTableSnapshot,
	readTableSnapshot,
	resetWorkspaceStore
} from '@studio/core/workspace-store'
import {
	useTableImport,
	type ImportTarget
} from '@studio/features/database-studio/hooks/use-table-import'
import { useTableWrites } from '@studio/features/database-studio/hooks/use-table-writes'
import type { ImportRequest } from '@studio/features/database-studio/utils/row-import'

const backend = vi.hoisted(() => ({ adapter: {} }))

vi.mock('@studio/core/data-provider/context', async (importOriginal) => ({
	...(await importOriginal<typeof import('@studio/core/data-provider/context')>()),
	useAdapter: () => backend.adapter
}))

const CONNECTION = 'conn-1'
const USERS = 'public.users'
const ORDERS = 'public.orders'
const TARGET: ImportTarget = {
	connectionId: CONNECTION,
	tableName: USERS,
	label: 'users',
	columns: [],
	chunkSize: 1
}

function createRequest(total: number): ImportRequest {
	return {
		total,
		readRows: (start) => [{ position: start + 1, values: { name: `user ${start}` } }],
		unit: 'Row',
		stopOnError: false,
		signal: new AbortController().signal,
		onProgress: vi.fn()
	}
}

function storePage(tableId: string) {
	putTableSnapshot({
		connectionId: CONNECTION,
		tableId,
		columns: [],
		rows: [],
		totalCount: 0,
		visibleColumns: [],
		offset: 0,
		limit: 50,
		fetchedAt: 0,
		executionTime: 1
	})
}

function renderImport() {
	const queryClient = new QueryClient()
	const spies = { loadTableData: vi.fn(), toast: vi.fn() }

	function useImport({ table }: { table: string }) {
		const { insertImportedRows, finishImport } = useDataMutation()
		const { openTable } = useTableWrites({
			activeConnectionId: CONNECTION,
			tableRefName: table,
			setTableData: vi.fn(),
			loadTableData: spies.loadTableData
		})
		return useTableImport({ openTable, insertImportedRows, finishImport, toast: spies.toast })
	}

	const { result, rerender } = renderHook(useImport, {
		initialProps: { table: USERS },
		wrapper: ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
		)
	})
	return { result, rerender, spies }
}

afterEach(resetWorkspaceStore)

describe('useTableImport', () => {
	it('leaves the table on screen alone when the import went to another one', async () => {
		let finishInsert = () => {}
		const insertRows = vi.fn(
			() =>
				new Promise((resolve) => {
					finishInsert = () =>
						resolve({
							ok: true,
							data: { success: true, affected_rows: 1, message: null }
						})
				})
		)
		backend.adapter = { insertRows }
		storePage(USERS)
		storePage(ORDERS)
		const { result, rerender, spies } = renderImport()

		const running = result.current.importInto(TARGET, createRequest(1))
		rerender({ table: ORDERS })
		finishInsert()
		await act(async () => {
			await running
		})

		expect(insertRows).toHaveBeenCalledWith(CONNECTION, USERS, [{ name: 'user 0' }])
		expect(spies.loadTableData).not.toHaveBeenCalled()
		expect(readTableSnapshot(CONNECTION, USERS)).toBeUndefined()
		expect(readTableSnapshot(CONNECTION, ORDERS)).toBeDefined()
	})

	it('reloads the table once when only part of the rows was saved', async () => {
		backend.adapter = {
			insertRows: vi
				.fn()
				.mockResolvedValueOnce({
					ok: true,
					data: { success: true, affected_rows: 1, message: null }
				})
				.mockResolvedValue({ ok: false, error: 'not null', savedNothing: true })
		}
		const { result, spies } = renderImport()

		await act(async () => {
			const summary = await result.current.importInto(TARGET, createRequest(3))
			expect(summary).toMatchObject({ saved: 1, failed: 2, unknown: 0, notAttempted: 0 })
		})

		expect(spies.loadTableData).toHaveBeenCalledOnce()
		expect(spies.toast).toHaveBeenCalledOnce()
	})
})
