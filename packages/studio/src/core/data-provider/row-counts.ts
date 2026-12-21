import type { QueryClient } from '@tanstack/react-query'
import { dispatchRowCountsChanged, dispatchSchemaRefresh } from '@studio/core/schema-refresh'
import { dropTableSnapshotsForConnection, setSchema } from '@studio/core/workspace-store'
import type { DatabaseSchema } from '@studio/lib/bindings'
import { getTableRefParts } from '@studio/shared/utils/table-ref'

/** What a finished SQL statement changed, as reported by the desktop backend. */
export type DatabaseChangedPayload = {
	connectionId: string
	change: 'rows' | 'rowCounts' | 'schema'
}

type PendingRefresh = {
	timer: ReturnType<typeof setTimeout>
	refreshesSchema: boolean
}

const REFRESH_DELAY_MS = 150

const pendingRefreshes = new Map<string, PendingRefresh>()

/**
 * @name patchTableRowCount
 * @description Adds a known number of rows to the count of one table, so a write in the grid needs no schema refresh. While a schema load runs it starts that load again, because the loading schema may or may not include the write.
 * @example
 * patchTableRowCount(queryClient, connectionId, 'public.users', -2)
 */
export function patchTableRowCount(
	queryClient: QueryClient,
	connectionId: string,
	tableRef: string,
	delta: number
): void {
	if (delta === 0) return
	dispatchRowCountsChanged(connectionId)

	const queryKey = ['schema', connectionId]
	if (queryClient.isFetching({ queryKey, exact: true }) > 0) {
		void queryClient.invalidateQueries({ queryKey, exact: true })
		return
	}

	const state = queryClient.getQueryState<DatabaseSchema>(queryKey)
	if (!state?.data || state.isInvalidated) return
	const { schemaName, tableName } = getTableRefParts(tableRef)
	const target = state.data.tables.find(
		(table) => table.name === tableName && (!schemaName || table.schema === schemaName)
	)
	if (typeof target?.row_count_estimate !== 'number') return

	const count = Math.max(0, target.row_count_estimate + delta)
	const schema = {
		...state.data,
		tables: state.data.tables.map((table) =>
			table === target ? { ...table, row_count_estimate: count } : table
		)
	}
	queryClient.setQueryData(queryKey, schema, { updatedAt: state.dataUpdatedAt })
	setSchema(connectionId, schema, state.dataUpdatedAt)
}

/**
 * @name applyDatabaseChange
 * @description Drops the stored table pages of a connection and refreshes its schema or row counts when a SQL statement changed them. Changes in quick succession, such as a long script, share one refresh.
 * @example
 * applyDatabaseChange(queryClient, { connectionId, change: 'rowCounts' })
 */
export function applyDatabaseChange(
	queryClient: QueryClient,
	{ connectionId, change }: DatabaseChangedPayload
): void {
	dropTableSnapshotsForConnection(connectionId)
	if (change === 'rows') return

	const pending = pendingRefreshes.get(connectionId)
	if (pending) clearTimeout(pending.timer)
	const refreshesSchema = change === 'schema' || pending?.refreshesSchema === true

	const timer = setTimeout(() => {
		pendingRefreshes.delete(connectionId)
		// Mounted schema queries refetch on the event; this marks an unmounted one as stale.
		void queryClient.invalidateQueries({
			queryKey: ['schema', connectionId],
			refetchType: refreshesSchema ? 'none' : 'active'
		})
		if (refreshesSchema) dispatchSchemaRefresh(connectionId)
		else dispatchRowCountsChanged(connectionId)
	}, REFRESH_DELAY_MS)
	pendingRefreshes.set(connectionId, { timer, refreshesSchema })
}
