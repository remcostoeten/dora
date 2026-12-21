import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Connection } from '@studio/features/connections/types'
import type { DatabaseInfo, JsonValue, MutationResult, ResultWrite } from '@studio/lib/bindings'
import { getTableRefId } from '@studio/shared/utils/table-ref'
import { groupByRow, paintRows, rekeyRows } from '@studio/shared/utils/row-identity'
import { dataFileSourcesQueryKey } from '@studio/features/database-studio/hooks/use-data-file-sources'
import {
	dropTableSnapshot,
	patchTableSnapshotRows,
	readSchemaEntry,
	readTableSnapshot,
	setConnections,
	setConnectionsError,
	setConnectionsLoading
} from '@studio/core/workspace-store'
import { dispatchRowCountsChanged } from '@studio/core/schema-refresh'
import { useAdapter, useIsTauri } from './context'
import { applyDatabaseChange, patchTableRowCount, type DatabaseChangedPayload } from './row-counts'
import { schemaQueryOptions } from './schema-query'
import { getAdapterError, type AdapterResult, type CellWrite } from './types'

export function useConnections() {
	const adapter = useAdapter()

	const query = useQuery({
		queryKey: ['connections'],
		queryFn: async function () {
			const res = await adapter.getConnections()
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		}
	})

	// Mirror the result into the workspace store so the shell can read
	// connections through a narrow selector instead of a query subscription.
	// Normalizing is idempotent, so every caller of this hook writing the same
	// list costs nothing. Track 2 PR B replaces the query with `bootstrap`.
	const { data, isLoading, error } = query

	useEffect(
		function syncConnectionsToWorkspaceStore() {
			if (data) setConnections(data)
		},
		[data]
	)

	useEffect(
		function syncConnectionsStatusToWorkspaceStore() {
			if (isLoading) setConnectionsLoading()
			else if (error)
				setConnectionsError(error instanceof Error ? error.message : String(error))
		},
		[isLoading, error]
	)

	return query
}

export function useConnectionMutations() {
	const adapter = useAdapter()
	const queryClient = useQueryClient()

	const addConnection = useMutation({
		mutationFn: async (params: { name: string; databaseType: DatabaseInfo }) => {
			const res = await adapter.addConnection(params.name, params.databaseType)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		},
		onSuccess: function () {
			queryClient.invalidateQueries({ queryKey: ['connections'] })
		}
	})

	const updateConnection = useMutation({
		mutationFn: async (params: {
			id: string
			name: string
			databaseType: DatabaseInfo
			clearPassword?: boolean
		}) => {
			const res = await adapter.updateConnection(
				params.id,
				params.name,
				params.databaseType,
				params.clearPassword
			)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		},
		onSuccess: function () {
			queryClient.invalidateQueries({ queryKey: ['connections'] })
		}
	})

	const removeConnection = useMutation({
		mutationFn: async (id: string) => {
			const res = await adapter.removeConnection(id)
			if (!res.ok) throw new Error(getAdapterError(res))
		},
		onMutate: async function (id) {
			await queryClient.cancelQueries({ queryKey: ['connections'] })
			const previousConnections = queryClient.getQueryData<Connection[]>(['connections'])
			queryClient.setQueryData<Connection[]>(['connections'], function (current) {
				if (!current) return current
				return current.filter(function (connection) {
					return connection.id !== id
				})
			})
			return { previousConnections }
		},
		onError: function (_error, _id, context) {
			if (context?.previousConnections) {
				queryClient.setQueryData(['connections'], context.previousConnections)
			}
		},
		onSettled: function () {
			queryClient.invalidateQueries({ queryKey: ['connections'] })
		}
	})

	const connectToDatabase = useMutation({
		mutationFn: async (connectionId: string) => {
			const res = await adapter.connectToDatabase(connectionId)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		},
		onSuccess: function (result, connectionId) {
			if (result.fileSources) {
				queryClient.setQueryData(dataFileSourcesQueryKey(connectionId), result.fileSources)
			}
		}
	})

	const disconnectFromDatabase = useMutation({
		mutationFn: async (connectionId: string) => {
			const res = await adapter.disconnectFromDatabase(connectionId)
			if (!res.ok) throw new Error(getAdapterError(res))
		}
	})

	const testConnection = useMutation({
		mutationFn: async (connectionId: string) => {
			const res = await adapter.testConnection(connectionId)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		}
	})

	async function refreshConnections() {
		const res = await adapter.getConnections()
		if (!res.ok) return
		queryClient.setQueryData(['connections'], res.data)
		setConnections(res.data)
	}

	return {
		addConnection,
		updateConnection,
		removeConnection,
		connectToDatabase,
		refreshConnections,
		disconnectFromDatabase,
		testConnection
	}
}

export function useSchema(connectionId: string | undefined) {
	const adapter = useAdapter()
	const queryClient = useQueryClient()

	useEffect(
		function listenForSchemaRefresh() {
			if (!connectionId) return

			function onSchemaRefresh(event: Event) {
				const customEvent = event as CustomEvent<{ connectionId?: string }>
				const targetConnectionId = customEvent.detail?.connectionId
				if (!targetConnectionId || targetConnectionId === connectionId) {
					void queryClient.invalidateQueries({ queryKey: ['schema', connectionId] })
				}
			}

			window.addEventListener('dora-schema-refresh', onSchemaRefresh as EventListener)
			return function () {
				window.removeEventListener('dora-schema-refresh', onSchemaRefresh as EventListener)
			}
		},
		[connectionId, queryClient]
	)

	return useQuery({
		...schemaQueryOptions(adapter, queryClient, connectionId ?? ''),
		enabled: !!connectionId,
		// Seed from the workspace-store mirror: a bootstrap entry carries
		// `fetchedAt: 0`, so the sidebar paints synchronously after a webview
		// reload while react-query still refetches in the background; an
		// in-session mirror carries a real timestamp and skips the refetch
		// within staleTime.
		initialData: function () {
			return connectionId ? readSchemaEntry(connectionId)?.schema : undefined
		},
		initialDataUpdatedAt: function () {
			return connectionId ? readSchemaEntry(connectionId)?.fetchedAt : undefined
		},
		// Schema freshness is driven explicitly by `dora-schema-refresh` events
		// (DDL, imports) and patched row counts, so we don't auto-refetch on focus or
		// reconnect. Without this, closing a focus-trapping modal like the
		// connection dialog re-runs connect + getSchema and reloads everything,
		// even when nothing was edited.
		refetchOnWindowFocus: false,
		refetchOnReconnect: false
	})
}

function useBackendEvent<Payload>(name: string, handler: (payload: Payload) => void) {
	const isTauri = useIsTauri()
	const handlerRef = useRef(handler)
	handlerRef.current = handler

	useEffect(
		function listenForBackendEvent() {
			if (!isTauri) return
			let disposed = false
			let unlisten: (() => void) | undefined

			void import('@tauri-apps/api/event')
				.then(({ listen }) =>
					listen<Payload>(name, (event) => handlerRef.current(event.payload))
				)
				.then((cleanup) => {
					if (disposed) cleanup()
					else unlisten = cleanup
				})
				.catch((error) => {
					console.warn(`Failed to listen for ${name}:`, error)
				})

			return function cleanup() {
				disposed = true
				unlisten?.()
			}
		},
		[isTauri, name]
	)
}

/**
 * Keeps schemas and row counts current while the backend changes them. Mounted
 * exactly once (workspace startup).
 *
 * `schema-row-counts-updated` means the backend counted tables and patched its
 * cached schema, so the refetch is one cheap IPC, not a re-introspection.
 * `database-changed` means a SQL statement finished; only its `schema` change
 * leads to a `dora-schema-refresh`.
 */
export function useDatabaseChangeListener() {
	const queryClient = useQueryClient()

	useBackendEvent<{ connectionId: string }>('schema-row-counts-updated', ({ connectionId }) => {
		void queryClient.invalidateQueries({ queryKey: ['schema', connectionId] })
		dispatchRowCountsChanged(connectionId)
	})
	useBackendEvent<DatabaseChangedPayload>('database-changed', (payload) => {
		applyDatabaseChange(queryClient, payload)
	})
}

export function useExecuteQuery() {
	const adapter = useAdapter()

	return useMutation({
		mutationFn: async (params: { connectionId: string; query: string }) => {
			const res = await adapter.executeQuery(params.connectionId, params.query)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		}
	})
}

const NOTHING_TO_WRITE: MutationResult = { success: true, affected_rows: 0, message: null }

/** The database no longer holds the rows as shown, so a write did not do what it says. */
export class RowChangedError extends Error {
	readonly affectedRows: number

	constructor(
		message = 'This row was changed or is gone. Run the query again to see the current data.',
		affectedRows = 0
	) {
		super(message)
		this.name = 'RowChangedError'
		this.affectedRows = affectedRows
	}
}

/** The database gave no result. Without `savedNothing`, it may still have saved the write. */
export class WriteFailedError extends Error {
	readonly savedNothing: boolean

	constructor(message: string, savedNothing: boolean) {
		super(message)
		this.name = 'WriteFailedError'
		this.savedNothing = savedNothing
	}
}

/**
 * @name requireMutationOutcome
 * @description Rejects failed writes and counts that differ from the requested matches. A delete may count fewer rows, because a row that was already gone needs no delete.
 * @example
 * requireMutationOutcome(result, 'update', cells.length)
 */
export function requireMutationOutcome(
	result: AdapterResult<MutationResult>,
	operation: 'update' | 'delete' | 'insert' | 'duplicate',
	expected: number
): MutationResult {
	if (!result.ok)
		throw new WriteFailedError(getAdapterError(result), result.savedNothing === true)
	const outcome = result.data
	if (!outcome.success)
		throw new RowChangedError(outcome.message?.trim() || undefined, outcome.affected_rows)
	if (operation !== 'delete' && outcome.affected_rows !== expected) {
		throw new RowChangedError(
			`Expected ${expected} row(s) for ${operation}, received ${outcome.affected_rows}.`,
			outcome.affected_rows
		)
	}
	return outcome
}

type WriteTarget = { connectionId: string; tableName: string }

type SavedCell = { primaryKeyValue: unknown; columnName: string; newValue: unknown }

/** Carries saved cells over to the stored page, so a table the user returns to shows them. */
function saveCellsToSnapshot(
	connectionId: string,
	tableName: string,
	primaryKeyColumn: string,
	cells: SavedCell[]
) {
	const snapshot = readTableSnapshot(connectionId, tableName)
	if (!snapshot) return
	const patches = groupByRow(
		cells.map((cell) => ({
			key: cell.primaryKeyValue,
			column: cell.columnName,
			value: cell.newValue
		}))
	)
	const nextKeys = new Map(
		cells
			.filter((cell) => cell.columnName === primaryKeyColumn)
			.map((cell) => [cell.primaryKeyValue, cell.newValue])
	)
	const painted = paintRows(snapshot.rows, primaryKeyColumn, patches)
	const rows = rekeyRows(painted, primaryKeyColumn, nextKeys)
	if (rows !== snapshot.rows) patchTableSnapshotRows(connectionId, tableName, rows)
}

export function useDataMutation() {
	const adapter = useAdapter()
	const queryClient = useQueryClient()

	function countChangedRows(
		target: WriteTarget,
		result: AdapterResult<MutationResult>,
		direction: 'added' | 'removed'
	) {
		if (!result.ok) return
		const rows = result.data.affected_rows
		const delta = direction === 'added' ? rows : -rows
		patchTableRowCount(queryClient, target.connectionId, target.tableName, delta)
	}

	const updateCell = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			primaryKeyColumn: string
			primaryKeyValue: unknown
			columnName: string
			newValue: unknown
		}) => {
			const res = await adapter.updateCell(
				params.connectionId,
				params.tableName,
				params.primaryKeyColumn,
				params.primaryKeyValue as JsonValue,
				params.columnName,
				params.newValue as JsonValue
			)
			return requireMutationOutcome(res, 'update', 1)
		},
		onSuccess: (_data, edit) => {
			saveCellsToSnapshot(edit.connectionId, edit.tableName, edit.primaryKeyColumn, [edit])
		},
		onError: (_error, variables) => {
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	const deleteRows = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			primaryKeyColumn: string
			primaryKeyValues: unknown[]
		}) => {
			if (params.primaryKeyValues.length === 0) return NOTHING_TO_WRITE
			const res = await adapter.deleteRows(
				params.connectionId,
				params.tableName,
				params.primaryKeyColumn,
				params.primaryKeyValues as JsonValue[]
			)
			countChangedRows(params, res, 'removed')
			return requireMutationOutcome(res, 'delete', params.primaryKeyValues.length)
		},
		onSettled: (_data, _error, variables) => {
			// Row counts and positions moved; drop the snapshot so the next open
			// refetches rather than painting a page that no longer exists.
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	const writeResultRow = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			write: ResultWrite
		}) => {
			const { connectionId, write } = params
			const res = await adapter.writeResultRow(connectionId, write)
			if (!write.edit) {
				const tableName = getTableRefId({ schema: write.schema, name: write.table })
				countChangedRows({ connectionId, tableName }, res, 'removed')
			}
			return requireMutationOutcome(res, write.edit ? 'update' : 'delete', 1)
		},
		onSettled: (_data, _error, variables) => {
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	const insertRow = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			rowData: Record<string, unknown>
		}) => {
			const res = await adapter.insertRow(
				params.connectionId,
				params.tableName,
				params.rowData as Record<string, JsonValue>
			)
			countChangedRows(params, res, 'added')
			return requireMutationOutcome(res, 'insert', 1)
		},
		onSettled: function (_data, _error, variables) {
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	const updateCells = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			primaryKeyColumn: string
			cells: { primaryKeyValue: unknown; columnName: string; newValue: unknown }[]
		}) => {
			if (params.cells.length === 0) return NOTHING_TO_WRITE
			const res = await adapter.updateCells(
				params.connectionId,
				params.tableName,
				params.primaryKeyColumn,
				params.cells as CellWrite[]
			)
			return requireMutationOutcome(res, 'update', params.cells.length)
		},
		onSuccess: (_data, batch) => {
			const { connectionId, tableName, primaryKeyColumn, cells } = batch
			saveCellsToSnapshot(connectionId, tableName, primaryKeyColumn, cells)
		},
		onError: (_error, variables) => {
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	const insertRows = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			rows: Record<string, unknown>[]
		}) => {
			if (params.rows.length === 0) return NOTHING_TO_WRITE
			const res = await adapter.insertRows(
				params.connectionId,
				params.tableName,
				params.rows as Record<string, JsonValue>[]
			)
			countChangedRows(params, res, 'added')
			return requireMutationOutcome(res, 'insert', params.rows.length)
		},
		onSettled: function (_data, _error, variables) {
			// A failed batch can still have inserted rows; the backend then counts the table again.
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	const duplicateRows = useMutation({
		mutationFn: async (params: {
			connectionId: string
			tableName: string
			primaryKeyColumn: string
			primaryKeyValues: unknown[]
		}) => {
			if (params.primaryKeyValues.length === 0) return NOTHING_TO_WRITE
			const res = await adapter.duplicateRows(
				params.connectionId,
				params.tableName,
				params.primaryKeyColumn,
				params.primaryKeyValues as JsonValue[]
			)
			countChangedRows(params, res, 'added')
			return requireMutationOutcome(res, 'duplicate', params.primaryKeyValues.length)
		},
		onSettled: function (_data, _error, variables) {
			dropTableSnapshot(variables.connectionId, variables.tableName)
		}
	})

	/** Sends one part of an import. Call `finishImport` once after the last part. */
	async function insertImportedRows(target: WriteTarget, rows: Record<string, unknown>[]) {
		const res = await adapter.insertRows(
			target.connectionId,
			target.tableName,
			rows as Record<string, JsonValue>[]
		)
		return requireMutationOutcome(res, 'insert', rows.length)
	}

	/** Drops the stored page of the table and reads the row counts again. */
	function finishImport({ connectionId, tableName }: WriteTarget) {
		dropTableSnapshot(connectionId, tableName)
		dispatchRowCountsChanged(connectionId)
		void queryClient.invalidateQueries({ queryKey: ['schema', connectionId] })
	}

	return {
		updateCell,
		updateCells,
		deleteRows,
		writeResultRow,
		insertRow,
		insertRows,
		duplicateRows,
		insertImportedRows,
		finishImport
	}
}

export function useQueryHistory(connectionId: string | undefined, limit?: number) {
	const adapter = useAdapter()

	return useQuery({
		queryKey: ['queryHistory', connectionId, limit],
		queryFn: async function () {
			if (!connectionId) throw new Error('No connection ID')
			const res = await adapter.getQueryHistory(connectionId, limit)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		},
		enabled: !!connectionId
	})
}

export function useScripts(connectionId: string | null) {
	const adapter = useAdapter()

	return useQuery({
		queryKey: ['scripts', connectionId],
		queryFn: async function () {
			const res = await adapter.getScripts(connectionId)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		}
	})
}

export function useScriptMutations() {
	const adapter = useAdapter()
	const queryClient = useQueryClient()

	const saveScript = useMutation({
		mutationFn: async (params: {
			name: string
			content: string
			connectionId: string | null
			description?: string | null
		}) => {
			const res = await adapter.saveScript(
				params.name,
				params.content,
				params.connectionId,
				params.description
			)
			if (!res.ok) throw new Error(getAdapterError(res))
			return res.data
		},
		onSuccess: function (_data, variables) {
			queryClient.invalidateQueries({ queryKey: ['scripts', variables.connectionId] })
		}
	})

	const updateScript = useMutation({
		mutationFn: async (params: {
			id: number
			name: string
			content: string
			connectionId: string | null
			description?: string | null
		}) => {
			const res = await adapter.updateScript(
				params.id,
				params.name,
				params.content,
				params.connectionId,
				params.description
			)
			if (!res.ok) throw new Error(getAdapterError(res))
		},
		onSuccess: function (_data, variables) {
			queryClient.invalidateQueries({ queryKey: ['scripts', variables.connectionId] })
		}
	})

	const deleteScript = useMutation({
		mutationFn: async (id: number) => {
			const res = await adapter.deleteScript(id)
			if (!res.ok) throw new Error(getAdapterError(res))
		},
		onSuccess: function () {
			queryClient.invalidateQueries({ queryKey: ['scripts'] })
		}
	})

	return {
		saveScript,
		updateScript,
		deleteScript
	}
}
