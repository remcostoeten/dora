import type {
	TableData,
	SortDescriptor,
	FilterDescriptor,
	FilterConjunction,
	FilterGroup,
	ColumnDefinition,
	ColumnOrigin
} from '@studio/features/database-studio/types'
import { buildWhereClauseFrom } from '../filter-sql'
import { nextPollDelay, QUERY_POLL_INITIAL_MS } from '../poll-delay'
import type {
	ConnectionInfo,
	DatabaseSchema,
	MutationResult,
	QueryHistoryEntry,
	JsonValue,
	DatabaseInfo,
	SavedQuery,
	QueryEvent
} from '@studio/lib/bindings'
import { commands } from '@studio/lib/bindings'
import { Channel } from '@tauri-apps/api/core'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { noop } from '@studio/shared/utils/noop'
import {
	buildDropColumnSql,
	getColumnSqlIdentifier,
	getTableRefParts,
	getTableSqlIdentifier,
	type TableDialect
} from '@studio/shared/utils/table-ref'
import type {
	CellWrite,
	AdapterResult,
	BootstrapSnapshot,
	DataAdapter,
	ExecuteQueryOptions,
	QueryResult
} from '../types'
import { BufferedQueryRowSource, QUERY_PAGE_SIZE, parseQueryRows } from '../query-row-source'

import { backendToFrontendConnection } from '@studio/features/connections/utils/mapping'
import type { Connection } from '@studio/features/connections/types'

function databaseInfoToDialect(databaseType: DatabaseInfo): TableDialect {
	if ('Postgres' in databaseType) return 'postgres'
	if ('CockroachDB' in databaseType) return 'cockroach'
	if ('MySQL' in databaseType) return 'mysql'
	if ('MariaDB' in databaseType) return 'mariadb'
	if ('DuckDB' in databaseType) return 'duckdb'
	if ('LibSQL' in databaseType) return 'libsql'
	if ('Mssql' in databaseType) return 'mssql'
	return 'sqlite'
}

function createConnectionDialectResolver() {
	const dialectByConnectionId = new Map<string, TableDialect>()

	function rememberConnections(connections: ConnectionInfo[]) {
		for (const connection of connections) {
			dialectByConnectionId.set(
				connection.id,
				databaseInfoToDialect(connection.database_type)
			)
		}
	}

	async function resolveConnectionDialect(
		connectionId: string
	): Promise<TableDialect | undefined> {
		const cached = dialectByConnectionId.get(connectionId)
		if (cached) return cached

		const result = await commands.getConnections()
		if (result.status !== 'ok') return undefined

		rememberConnections(result.data)
		return dialectByConnectionId.get(connectionId)
	}

	return {
		rememberConnections,
		resolveConnectionDialect
	}
}

function ok<T>(data: T): AdapterResult<T> {
	return { ok: true, data }
}

function err<T>(error: string): AdapterResult<T> {
	return { ok: false, error }
}

const formatError = formatBackendError

/**
 * How long to poll a backend query before giving up. The previous 5s (50 ×
 * 100ms) was too tight for cloud Postgres (Neon/Supabase) cold starts and large
 * tables, and the timeout fell through to a misleading "Failed to get columns".
 */
const QUERY_POLL_TIMEOUT_MS = 30_000
const QUERY_STREAMING_ENABLED =
	(
		import.meta as unknown as {
			env?: { VITE_QUERY_STREAMING?: string }
		}
	).env?.VITE_QUERY_STREAMING !== '0'

type QueryPage = Extract<Awaited<ReturnType<typeof commands.fetchQuery>>, { status: 'ok' }>['data']

type FirstPage = Pick<QueryPage, 'first_page' | 'page_count'>

type QueryPollResult =
	| { kind: 'completed'; pageInfo: QueryPage }
	| { kind: 'error'; message: string }
	| { kind: 'timeout' }
	| { kind: 'fetch-failed' }

type StreamStatement = {
	columns: JsonValue
	pages: Map<number, JsonValue>
	pageCount: number
	rowsReceived: number
	affectedRows: number
	executionTime: number
	error?: string
	resolve?: () => void
	terminal: boolean
}

const STREAM_PAGE_CACHE_LIMIT = 8

/**
 * Poll a started query to a terminal state. Distinguishes a real timeout (still
 * running) from completion and error, so callers never mistake "still running"
 * for "no columns". When `waitUntilSettled` or `onSlow` is passed, keeps polling
 * past 30s and notifies `onSlow` once so the caller can keep Cancel live.
 */
async function pollQueryToCompletion(
	queryId: number,
	options?: Pick<ExecuteQueryOptions, 'onSlow' | 'waitUntilSettled'>
): Promise<QueryPollResult> {
	const start = performance.now()
	const deadline = start + QUERY_POLL_TIMEOUT_MS
	const keepWaiting = Boolean(options?.waitUntilSettled || options?.onSlow)
	let slowNotified = false
	let interval = QUERY_POLL_INITIAL_MS

	while (keepWaiting || performance.now() < deadline) {
		const fetchResult = await commands.fetchQuery(queryId)
		if (fetchResult.status !== 'ok') {
			console.error(
				'[TauriAdapter] Failed to fetch query status for ID:',
				queryId,
				fetchResult
			)
			return { kind: 'fetch-failed' }
		}
		const pageInfo = fetchResult.data
		if (pageInfo.status === 'Completed') {
			return { kind: 'completed', pageInfo }
		}
		if (pageInfo.status === 'Error') {
			return { kind: 'error', message: pageInfo.error || 'Query failed' }
		}
		if (keepWaiting && !slowNotified && performance.now() >= deadline) {
			slowNotified = true
			options?.onSlow?.(Math.round(performance.now() - start))
		}
		await delay(interval)
		interval = nextPollDelay(interval)
	}
	return { kind: 'timeout' }
}

function createStreamStatement(): StreamStatement {
	return {
		columns: [],
		pages: new Map(),
		pageCount: 0,
		rowsReceived: 0,
		affectedRows: 0,
		executionTime: 0,
		terminal: false
	}
}

function getStreamStatement(
	statements: Map<number, StreamStatement>,
	queryId: number
): StreamStatement {
	let statement = statements.get(queryId)
	if (!statement) {
		statement = createStreamStatement()
		statements.set(queryId, statement)
	}
	return statement
}

function waitForStreamStatement(
	statement: StreamStatement,
	options?: Pick<ExecuteQueryOptions, 'onSlow' | 'waitUntilSettled'>
): Promise<void> {
	if (statement.terminal) return Promise.resolve()

	const keepWaiting = Boolean(options?.waitUntilSettled || options?.onSlow)

	return new Promise((resolve, reject) => {
		const timeout = window.setTimeout(() => {
			if (keepWaiting) {
				options?.onSlow?.(QUERY_POLL_TIMEOUT_MS)
				return
			}
			reject(
				new Error(
					`Query is still running after ${QUERY_POLL_TIMEOUT_MS / 1000}s. Try again or reconnect.`
				)
			)
		}, QUERY_POLL_TIMEOUT_MS)
		statement.resolve = () => {
			window.clearTimeout(timeout)
			resolve()
		}
	})
}

function applyQueryEvent(statements: Map<number, StreamStatement>, event: QueryEvent): void {
	const statement = getStreamStatement(statements, event.query_id)

	switch (event.type) {
		case 'columns':
			statement.columns = event.columns
			break
		case 'row_batch':
			statement.pages.set(event.page_index, event.rows)
			while (statement.pages.size > STREAM_PAGE_CACHE_LIMIT) {
				const oldestPage = statement.pages.keys().next().value
				if (oldestPage === undefined) break
				statement.pages.delete(oldestPage)
			}
			statement.pageCount = Math.max(statement.pageCount, event.page_index + 1)
			break
		case 'progress':
			statement.rowsReceived = event.rows_received
			break
		case 'done':
			statement.affectedRows = event.affected_rows
			statement.executionTime = event.elapsed_ms
			statement.terminal = true
			statement.resolve?.()
			break
		case 'error':
			statement.error = event.message
			statement.terminal = true
			statement.resolve?.()
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

export function createTauriAdapter(): DataAdapter {
	const { rememberConnections, resolveConnectionDialect } = createConnectionDialectResolver()
	const pendingConnects = new Map<string, Promise<unknown>>()

	return {
		async bootstrap(): Promise<AdapterResult<BootstrapSnapshot>> {
			const result = await commands.bootstrap()
			if (result.status !== 'ok') return err(formatError(result.error))

			rememberConnections(result.data.connections)
			return ok({
				connections: result.data.connections.map(backendToFrontendConnection),
				settings: result.data.settings,
				savedQueries: result.data.savedQueries,
				snippets: result.data.snippets,
				snippetFolders: result.data.snippetFolders,
				schemas: result.data.schemas.map(function (entry) {
					return { connectionId: entry.connectionId, schema: entry.schema }
				})
			})
		},

		async getConnections(): Promise<AdapterResult<Connection[]>> {
			const result = await commands.getConnections()
			if (result.status === 'ok') {
				rememberConnections(result.data)
				return ok(result.data.map(backendToFrontendConnection))
			}
			return err(formatError(result.error))
		},

		async addConnection(
			name: string,
			databaseType: DatabaseInfo
		): Promise<AdapterResult<Connection>> {
			const result = await commands.addConnection(name, databaseType, null)
			if (result.status === 'ok') {
				rememberConnections([result.data])
				return ok(backendToFrontendConnection(result.data))
			}
			return err(formatError(result.error))
		},

		async updateConnection(
			id: string,
			name: string,
			databaseType: DatabaseInfo,
			clearPassword = false
		): Promise<AdapterResult<Connection>> {
			const result = await commands.updateConnection(
				id,
				name,
				databaseType,
				clearPassword,
				null
			)
			if (result.status === 'ok') {
				rememberConnections([result.data])
				return ok(backendToFrontendConnection(result.data))
			}
			return err(formatError(result.error))
		},

		async removeConnection(id: string): Promise<AdapterResult<void>> {
			const result = await commands.removeConnection(id)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async connectToDatabase(
			connectionId: string
		): Promise<AdapterResult<import('@studio/lib/bindings').DatabaseConnectResult>> {
			const pending = commands.connectToDatabase(connectionId)
			pendingConnects.set(connectionId, pending)
			try {
				const result = await pending
				if (result.status === 'ok') {
					return ok(result.data)
				}
				return err(formatError(result.error))
			} finally {
				if (pendingConnects.get(connectionId) === pending) {
					pendingConnects.delete(connectionId)
				}
			}
		},

		async getDataFileSourceStatus(connectionId: string) {
			const result = await commands.getDataFileSourceStatus(connectionId)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async retryDataFileRegistration(connectionId: string) {
			const result = await commands.retryDataFileRegistration(connectionId)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async saveDataFileSessionAsDuckdb(
			connectionId: string,
			destinationPath: string,
			overwrite: boolean
		) {
			const result = await commands.saveDataFileSessionAsDuckdb(
				connectionId,
				destinationPath,
				overwrite
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async importFilesIntoDuckdb(connectionId: string, filePaths: string[]) {
			const result = await commands.importFilesIntoDuckdb(connectionId, filePaths)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async disconnectFromDatabase(connectionId: string): Promise<AdapterResult<void>> {
			const result = await commands.disconnectFromDatabase(connectionId)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async testConnection(connectionId: string): Promise<AdapterResult<boolean>> {
			const result = await commands.getConnections()
			if (result.status !== 'ok') {
				return err(formatError(result.error))
			}
			const conn = result.data.find(function (c) {
				return c.id === connectionId
			})
			if (!conn) {
				return err('Connection not found')
			}
			const testResult = await commands.testConnection(conn.database_type, conn.id)
			if (testResult.status === 'ok') {
				return ok(testResult.data)
			}
			return err(formatError(testResult.error))
		},

		async resolvePostgresRelation(connectionId, tableOid, identifier, key) {
			const result = await commands.resolvePostgresRelation(
				connectionId,
				tableOid,
				identifier,
				key
			)
			return result.status === 'ok' ? ok(result.data) : err(formatError(result.error))
		},

		async writeResultRow(connectionId, write) {
			const result = await commands.writeResultRow(connectionId, write)
			return result.status === 'ok' ? ok(result.data) : err(formatError(result.error))
		},

		async getSchema(connectionId: string): Promise<AdapterResult<DatabaseSchema>> {
			const result = await commands.getDatabaseSchema(connectionId)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async executeBatch(
			connectionId: string,
			statements: string[]
		): Promise<AdapterResult<void>> {
			const result = await commands.executeBatch(connectionId, statements)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async dropTable(connectionId: string, tableName: string): Promise<AdapterResult<void>> {
			const dialect = await resolveConnectionDialect(connectionId)
			const sql = `DROP TABLE IF EXISTS ${getTableSqlIdentifier(tableName, dialect)}`
			const result = await commands.executeBatch(connectionId, [sql])
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async dropColumn(
			connectionId: string,
			tableName: string,
			columnName: string
		): Promise<AdapterResult<void>> {
			const dialect = await resolveConnectionDialect(connectionId)
			const sql = buildDropColumnSql(tableName, columnName, dialect)
			const result = await commands.executeBatch(connectionId, [sql])
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async getDatabaseDDL(connectionId: string): Promise<AdapterResult<string>> {
			// Check connection first to get dialect
			const connResult = await commands.getConnections()
			if (connResult.status !== 'ok') {
				return err(formatError(connResult.error))
			}

			const conn = connResult.data.find(function (c) {
				return c.id === connectionId
			})
			if (!conn) {
				return err('Connection not found')
			}

			// Determine dialect from DatabaseInfo
			let dialect = 'postgresql'
			if ('SQLite' in conn.database_type) dialect = 'sqlite'
			if ('LibSQL' in conn.database_type) dialect = 'sqlite'

			const result = await commands.exportSchemaSql(connectionId, dialect)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async fetchTableData(
			connectionId: string,
			tableName: string,
			page: number,
			pageSize: number,
			sort?: SortDescriptor,
			filters?: FilterDescriptor[],
			conjunction?: FilterConjunction,
			filterGroup?: FilterGroup
		): Promise<AdapterResult<TableData>> {
			const startTime = performance.now()
			// Waits out an in-flight connect so the read is not failed and retried after the schema load.
			await pendingConnects.get(connectionId)?.catch(noop)
			const dialect = await resolveConnectionDialect(connectionId)
			let query = `SELECT * FROM ${getTableSqlIdentifier(tableName, dialect)}`

			const whereClause = buildWhereClauseFrom(filterGroup, filters, conjunction, dialect)
			if (whereClause) {
				query += ' WHERE ' + whereClause
			}

			if (dialect === 'mssql') {
				query += sort
					? ` ORDER BY ${getColumnSqlIdentifier(sort.column, dialect)} ${sort.direction.toUpperCase()}`
					: ' ORDER BY (SELECT NULL)'
				query += ` OFFSET ${page * pageSize} ROWS FETCH NEXT ${pageSize} ROWS ONLY`
			} else {
				if (sort) {
					query += ` ORDER BY "${sort.column}" ${sort.direction.toUpperCase()}`
				}

				query += ` LIMIT ${pageSize}`
				// PostHog's HogQL Query API rejects OFFSET for personal API keys, so
				// posthog browsing is limited to the first page rather than paged offsets.
				if (dialect !== 'posthog' && page > 0) {
					query += ` OFFSET ${page * pageSize}`
				}
			}

			const runResult = await commands.runQuery(connectionId, query, QUERY_POLL_TIMEOUT_MS)

			if (runResult.status !== 'ok') {
				console.error('[TauriAdapter] Query failed to start:', runResult.error)
				return err(formatError(runResult.error))
			}

			const statement = runResult.data
			if (statement.status === 'Error') {
				const message = statement.error || 'Query failed'
				console.error('[TauriAdapter] Query execution error:', message)
				return err(message)
			}
			if (statement.status !== 'Completed') {
				return err(
					`Query is still running after ${QUERY_POLL_TIMEOUT_MS / 1000}s. The database may be slow to respond (a serverless cold start, a large table, or a dropped connection). Try again or reconnect.`
				)
			}

			const columns = parseColumns(statement.columns ?? [])
			const rows = await readAllQueryRows(statement.query_id, statement, columns)

			return ok({
				columns,
				rows,
				totalCount: statement.affected_rows ?? 0,
				executionTime: Math.round(performance.now() - startTime)
			})
		},

		async executeQuery(
			connectionId: string,
			query: string,
			options?: ExecuteQueryOptions
		): Promise<AdapterResult<QueryResult>> {
			const startTime = performance.now()
			if (QUERY_STREAMING_ENABLED) {
				return executeStreamingQuery(connectionId, query, options, startTime)
			}

			const startResult = await commands.startQuery(connectionId, query)

			if (startResult.status !== 'ok') {
				console.error('[TauriAdapter] Query failed to start:', startResult.error)
				return err(formatError(startResult.error) || 'Failed to start query')
			}

			if (!startResult.data || startResult.data.length === 0) {
				console.error('[TauriAdapter] No query ID returned:', startResult)
				return err('Backend returned no query ID')
			}

			options?.onStarted?.(startResult.data)

			let finalRows: Record<string, unknown>[] = []
			let finalColumnDefs: ColumnDefinition[] = []
			let finalRowCount = 0

			let slowNotified = false
			const pollOptions = {
				waitUntilSettled: options?.waitUntilSettled,
				onSlow: options?.onSlow
					? (elapsedMs: number) => {
							if (slowNotified) return
							slowNotified = true
							options.onSlow?.(elapsedMs)
						}
					: undefined
			}

			for (const queryId of startResult.data) {
				const poll = await pollQueryToCompletion(queryId, pollOptions)
				if (poll.kind === 'fetch-failed') {
					return err('Failed to fetch query results')
				}
				if (poll.kind === 'timeout') {
					return err(
						`Query is still running after ${QUERY_POLL_TIMEOUT_MS / 1000}s. The database may be slow to respond (a serverless cold start, a large result, or a dropped connection). Try again or reconnect.`
					)
				}
				if (poll.kind === 'error') {
					if (poll.message === 'Query cancelled') return err('Query cancelled')
					console.error('[TauriAdapter] Query execution error:', poll.message)
					return err(poll.message)
				}

				const pageInfo = poll.pageInfo
				const columnsResult = await commands.getColumns(queryId)
				const columnDefs =
					columnsResult.status === 'ok' ? parseColumns(columnsResult.data ?? []) : []
				const rows = await readAllQueryRows(queryId, pageInfo, columnDefs)

				finalRows = rows
				finalColumnDefs = columnDefs
				finalRowCount = columnDefs.length ? rows.length : (pageInfo.affected_rows ?? 0)
			}

			return ok({
				rows: finalRows,
				columns: finalColumnDefs.map(function (col) {
					return col.name
				}),
				columnDefinitions: finalColumnDefs,
				rowCount: finalRowCount,
				executionTime: Math.round(performance.now() - startTime)
			})
		},

		async cancelActiveQuery(_connectionId: string): Promise<void> {
			await commands.cancelQuery()
		},

		async cancelQueries(queryIds: number[]): Promise<void> {
			await commands.cancelQueries(queryIds)
		},

		async updateCell(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValue: JsonValue,
			columnName: string,
			newValue: JsonValue
		): Promise<AdapterResult<MutationResult>> {
			const tableRef = getTableRefParts(tableName)
			const result = await commands.updateCell(
				connectionId,
				tableRef.tableName,
				tableRef.schemaName,
				primaryKeyColumn,
				primaryKeyValue,
				columnName,
				newValue
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async updateCells(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			cells: CellWrite[]
		): Promise<AdapterResult<MutationResult>> {
			const tableRef = getTableRefParts(tableName)
			const result = await commands.updateCells(
				connectionId,
				tableRef.tableName,
				tableRef.schemaName,
				primaryKeyColumn,
				cells.map(function (cell) {
					return {
						primary_key_value: cell.primaryKeyValue,
						column_name: cell.columnName,
						new_value: cell.newValue
					}
				})
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async insertRows(
			connectionId: string,
			tableName: string,
			rows: Record<string, JsonValue>[]
		): Promise<AdapterResult<MutationResult>> {
			const tableRef = getTableRefParts(tableName)
			const result = await commands.insertRows(
				connectionId,
				tableRef.tableName,
				tableRef.schemaName,
				rows
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return {
				ok: false,
				error: formatError(result.error),
				savedNothing: result.error.kind === 'NotSaved'
			}
		},

		async duplicateRows(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValues: JsonValue[]
		): Promise<AdapterResult<MutationResult>> {
			const tableRef = getTableRefParts(tableName)
			const result = await commands.duplicateRows(
				connectionId,
				tableRef.tableName,
				tableRef.schemaName,
				primaryKeyColumn,
				primaryKeyValues
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async deleteRows(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValues: JsonValue[]
		): Promise<AdapterResult<MutationResult>> {
			const tableRef = getTableRefParts(tableName)
			const result = await commands.deleteRows(
				connectionId,
				tableRef.tableName,
				tableRef.schemaName,
				primaryKeyColumn,
				primaryKeyValues
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async insertRow(
			connectionId: string,
			tableName: string,
			rowData: Record<string, JsonValue>
		): Promise<AdapterResult<MutationResult>> {
			const tableRef = getTableRefParts(tableName)
			const result = await commands.insertRow(
				connectionId,
				tableRef.tableName,
				tableRef.schemaName,
				rowData
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async getQueryHistory(
			connectionId: string,
			limit?: number
		): Promise<AdapterResult<QueryHistoryEntry[]>> {
			const result = await commands.getQueryHistory(connectionId, limit ?? null)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async getScripts(connectionId: string | null): Promise<AdapterResult<SavedQuery[]>> {
			const result = await commands.getScripts(connectionId)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async saveScript(
			name: string,
			content: string,
			connectionId: string | null,
			description?: string | null,
			folderId?: number | null
		): Promise<AdapterResult<number>> {
			const result = await commands.saveSnippet(
				name,
				content,
				null,
				null,
				null,
				connectionId,
				description ?? null,
				folderId ?? null
			)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async updateScript(
			id: number,
			name: string,
			content: string,
			connectionId: string | null,
			description?: string | null,
			folderId?: number | null
		): Promise<AdapterResult<void>> {
			const result = await commands.updateSnippet(
				id,
				name,
				content,
				null,
				null,
				null,
				description ?? null,
				folderId ?? null,
				connectionId
			)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async deleteScript(id: number): Promise<AdapterResult<void>> {
			const result = await commands.deleteScript(id)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		// Snippet Folder Management
		async getSnippetFolders() {
			const result = await commands.getSnippetFolders()
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async createSnippetFolder(name: string, parentId?: number | null) {
			const result = await commands.createSnippetFolder(name, parentId ?? null, null)
			if (result.status === 'ok') {
				return ok(result.data)
			}
			return err(formatError(result.error))
		},

		async updateSnippetFolder(id: number, name: string) {
			const result = await commands.updateSnippetFolder(id, name, null)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		},

		async deleteSnippetFolder(id: number) {
			const result = await commands.deleteSnippetFolder(id)
			if (result.status === 'ok') {
				return ok(undefined)
			}
			return err(formatError(result.error))
		}
	}
}

function delay(ms: number): Promise<void> {
	return new Promise(function (resolve) {
		setTimeout(resolve, ms)
	})
}

function parseColumnOrigin(col: Record<string, unknown>): ColumnOrigin | undefined {
	const { tableOid, columnId, typeOid, database, table, origin, mayBeTemporary, lossyRows } = col
	const hasPostgres =
		typeof tableOid === 'number' && typeof columnId === 'number' && typeof typeOid === 'number'
	const hasSqlite =
		typeof database === 'string' && typeof table === 'string' && typeof origin === 'string'
	if (!hasPostgres && lossyRows === undefined) return undefined
	return {
		postgres: hasPostgres ? { tableOid, columnId, typeOid } : undefined,
		sqlite: hasSqlite ? { database, table, column: origin } : undefined,
		mayBeTemporary: mayBeTemporary === true,
		lossyRows: Array.isArray(lossyRows)
			? lossyRows.filter((row): row is number => typeof row === 'number')
			: lossyRows === null
				? null
				: undefined
	}
}

function parseColumns(data: JsonValue): ColumnDefinition[] {
	if (!Array.isArray(data)) return []

	return data.map(function (col: JsonValue) {
		if (typeof col === 'string') {
			return { name: col, type: 'unknown', nullable: false, primaryKey: false }
		}
		if (!isRecord(col)) {
			return { name: String(col), type: 'unknown', nullable: false, primaryKey: false }
		}
		let foreignKey: ColumnDefinition['foreignKey'] = undefined
		const fk = col.foreign_key
		if (isRecord(fk) && typeof fk.referenced_table === 'string') {
			foreignKey = {
				referencedTable: fk.referenced_table as string,
				referencedColumn:
					typeof fk.referenced_column === 'string'
						? (fk.referenced_column as string)
						: '',
				referencedSchema:
					typeof fk.referenced_schema === 'string' && fk.referenced_schema
						? (fk.referenced_schema as string)
						: undefined
			}
		}
		return {
			name: typeof col.name === 'string' ? col.name : 'unknown',
			origin: parseColumnOrigin(col),
			type:
				typeof col.data_type === 'string'
					? col.data_type
					: typeof col.type === 'string'
						? col.type
						: 'unknown',
			nullable:
				typeof col.is_nullable === 'boolean'
					? col.is_nullable
					: typeof col.nullable === 'boolean'
						? col.nullable
						: false,
			primaryKey:
				typeof col.is_primary_key === 'boolean'
					? col.is_primary_key
					: typeof col.primary_key === 'boolean'
						? col.primary_key
						: false,
			foreignKey
		}
	})
}

/**
 * Collect every row of a completed query. The backend buffers results in pages
 * of `DEFAULT_QUERY_PAGE_SIZE` (50) rows; `first_page` is only page 0. Reading
 * `first_page` alone silently truncated any result larger than one page — an
 * ad-hoc SQL query capped at 50 rows, and a `pageSize > 50` browse/export (e.g.
 * the 10k-row table export) dropped everything past the first page. This walks
 * pages 1..page_count and concatenates them. Must only be called once the query
 * has reached `Completed`, so `page_count` reflects the full result.
 */
async function readAllQueryRows(
	queryId: number,
	pageInfo: FirstPage,
	columns: ColumnDefinition[]
): Promise<Record<string, unknown>[]> {
	const rows = parseQueryRows(pageInfo.first_page, columns)

	for (let pageIndex = 1; pageIndex < pageInfo.page_count; pageIndex++) {
		const pageResult = await commands.fetchPage(queryId, pageIndex)
		if (pageResult.status !== 'ok' || pageResult.data == null) {
			console.error(
				'[TauriAdapter] Failed to fetch page',
				pageIndex,
				'of',
				pageInfo.page_count,
				'for query',
				queryId
			)
			break
		}
		const pageRows = parseQueryRows(pageResult.data, columns)
		for (const row of pageRows) rows.push(row)
	}

	return rows
}

async function executeStreamingQuery(
	connectionId: string,
	query: string,
	options: ExecuteQueryOptions | undefined,
	startTime: number
): Promise<AdapterResult<QueryResult>> {
	const statements = new Map<number, StreamStatement>()
	const channel = new Channel<QueryEvent>()
	channel.onmessage = (event) => {
		applyQueryEvent(statements, event)
		if (event.type !== 'row_batch' || event.page_index !== 0) return

		const statement = getStreamStatement(statements, event.query_id)
		const columnDefinitions = parseColumns(statement.columns)
		const rows = parseQueryRows(event.rows, columnDefinitions)
		options?.onRows?.({
			rows,
			columns: columnDefinitions.map((column) => column.name),
			columnDefinitions,
			rowCount: rows.length,
			executionTime: Math.round(performance.now() - startTime)
		})
	}

	const startResult = await commands.startQueryStream(connectionId, query, channel)
	if (startResult.status !== 'ok') {
		return err(formatError(startResult.error) || 'Failed to start query')
	}
	if (startResult.data.length === 0) return err('Backend returned no query ID')

	options?.onStarted?.(startResult.data)
	let slowNotified = false
	const waitOptions = {
		waitUntilSettled: options?.waitUntilSettled,
		onSlow: options?.onSlow
			? (elapsedMs: number) => {
					if (slowNotified) return
					slowNotified = true
					options.onSlow?.(elapsedMs)
				}
			: undefined
	}
	for (const queryId of startResult.data) {
		await waitForStreamStatement(getStreamStatement(statements, queryId), waitOptions)
	}

	const queryId = startResult.data[startResult.data.length - 1]
	const statement = getStreamStatement(statements, queryId)
	if (statement.error) return err(statement.error)

	const columnDefinitions = parseColumns(statement.columns)
	const rowSource = new BufferedQueryRowSource(
		columnDefinitions,
		statement.pageCount,
		async (pageIndex) => {
			const pageResult = await commands.fetchPage(queryId, pageIndex)
			if (pageResult.status !== 'ok') throw new Error(formatError(pageResult.error))
			return pageResult.data
		}
	)
	for (const [pageIndex, page] of statement.pages) rowSource.push(pageIndex, page)

	const rowCount = statement.rowsReceived || statement.affectedRows
	const rows = await rowSource.rows({ start: 0, end: Math.min(rowCount, QUERY_PAGE_SIZE) })

	return ok({
		rows,
		rowSource,
		columns: columnDefinitions.map((column) => column.name),
		columnDefinitions,
		rowCount,
		executionTime: statement.executionTime || Math.round(performance.now() - startTime)
	})
}
