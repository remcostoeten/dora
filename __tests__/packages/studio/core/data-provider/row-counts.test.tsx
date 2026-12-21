import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataMutation } from '@studio/core/data-provider'
import { applyDatabaseChange, patchTableRowCount } from '@studio/core/data-provider/row-counts'
import { readSchemaEntry, resetWorkspaceStore } from '@studio/core/workspace-store'
import type { DatabaseSchema } from '@studio/lib/bindings'

const backend = vi.hoisted(() => ({ adapter: {} }))

vi.mock('@studio/core/data-provider/context', async (importOriginal) => ({
	...(await importOriginal<typeof import('@studio/core/data-provider/context')>()),
	useAdapter: () => backend.adapter
}))

const REFRESH_DELAY_MS = 150
const CONNECTION = 'conn-1'
const SCHEMA_KEY = ['schema', CONNECTION]
const SCHEMA: DatabaseSchema = {
	schemas: ['public', 'audit'],
	unique_columns: [],
	tables: [
		{ name: 'users', schema: 'public', columns: [], row_count_estimate: 10 },
		{ name: 'users', schema: 'audit', columns: [], row_count_estimate: 5 },
		{ name: 'events', schema: 'public', columns: [], row_count_estimate: null }
	]
}

function createClient() {
	const queryClient = new QueryClient()
	queryClient.setQueryData(SCHEMA_KEY, SCHEMA, { updatedAt: 1234 })
	return queryClient
}

function readCounts(queryClient: QueryClient) {
	const schema = queryClient.getQueryData<DatabaseSchema>(SCHEMA_KEY)
	return schema?.tables.map((table) => table.row_count_estimate)
}

describe('row counts', () => {
	const onSchemaRefresh = vi.fn()

	beforeEach(() => {
		vi.useFakeTimers()
		window.addEventListener('dora-schema-refresh', onSchemaRefresh)
	})

	afterEach(() => {
		window.removeEventListener('dora-schema-refresh', onSchemaRefresh)
		onSchemaRefresh.mockClear()
		vi.useRealTimers()
		resetWorkspaceStore()
	})

	it('patches only the named table and keeps the age of the schema', () => {
		const queryClient = createClient()
		patchTableRowCount(queryClient, CONNECTION, 'audit.users', 3)
		patchTableRowCount(queryClient, CONNECTION, 'public.users', -25)
		patchTableRowCount(queryClient, CONNECTION, 'public.events', 2)

		expect(readCounts(queryClient)).toEqual([0, 8, null])
		expect(queryClient.getQueryState(SCHEMA_KEY)?.dataUpdatedAt).toBe(1234)
		expect(readSchemaEntry(CONNECTION)?.schema.tables[1].row_count_estimate).toBe(8)
		expect(readSchemaEntry(CONNECTION)?.fetchedAt).toBe(1234)
		vi.advanceTimersByTime(REFRESH_DELAY_MS)
		expect(onSchemaRefresh).not.toHaveBeenCalled()
	})

	it('loads the schema again when a write lands during a schema load', () => {
		const queryClient = createClient()
		const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
		void queryClient.fetchQuery({ queryKey: SCHEMA_KEY, queryFn: () => new Promise(() => {}) })

		patchTableRowCount(queryClient, CONNECTION, 'public.users', 1)

		expect(invalidate).toHaveBeenCalledTimes(1)
		expect(readCounts(queryClient)).toEqual([10, 5, null])
	})

	it('refreshes the schema once for a script that changed structure and rows', () => {
		const queryClient = createClient()
		applyDatabaseChange(queryClient, { connectionId: CONNECTION, change: 'schema' })
		applyDatabaseChange(queryClient, { connectionId: CONNECTION, change: 'rowCounts' })
		expect(onSchemaRefresh).not.toHaveBeenCalled()

		vi.advanceTimersByTime(REFRESH_DELAY_MS)

		expect(onSchemaRefresh).toHaveBeenCalledTimes(1)
		expect(queryClient.getQueryState(SCHEMA_KEY)?.isInvalidated).toBe(true)
	})

	it('reads patched counts without a schema refresh', () => {
		const queryClient = createClient()
		applyDatabaseChange(queryClient, { connectionId: CONNECTION, change: 'rows' })
		vi.advanceTimersByTime(REFRESH_DELAY_MS)
		expect(queryClient.getQueryState(SCHEMA_KEY)?.isInvalidated).toBe(false)

		applyDatabaseChange(queryClient, { connectionId: CONNECTION, change: 'rowCounts' })
		vi.advanceTimersByTime(REFRESH_DELAY_MS)
		expect(queryClient.getQueryState(SCHEMA_KEY)?.isInvalidated).toBe(true)
		expect(onSchemaRefresh).not.toHaveBeenCalled()
	})

	it.each([
		{ affected: 0, counted: 10 },
		{ affected: 1, counted: 11 },
		{ affected: 2, counted: 12 }
	])('counts the $affected rows an insert really saved', async ({ affected, counted }) => {
		const queryClient = createClient()
		backend.adapter = {
			insertRow: async () => ({
				ok: true,
				data: { success: affected === 1, affected_rows: affected, message: null }
			})
		}
		const { result } = renderHook(() => useDataMutation(), {
			wrapper: ({ children }: { children: ReactNode }) => (
				<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
			)
		})

		const write = result.current.insertRow.mutateAsync({
			connectionId: CONNECTION,
			tableName: 'public.users',
			rowData: {}
		})
		await act(async () => {
			await write.catch(() => undefined)
		})

		expect(readCounts(queryClient)?.[0]).toBe(counted)
	})
})
