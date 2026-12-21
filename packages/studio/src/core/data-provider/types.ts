import type {
	TableData,
	SortDescriptor,
	FilterDescriptor,
	FilterConjunction,
	FilterGroup,
	ColumnDefinition
} from '@studio/features/database-studio/types'
import {
	DatabaseSchema,
	MutationResult,
	PostgresRelation,
	ResultWrite,
	QueryHistoryEntry,
	JsonValue,
	DatabaseInfo,
	SavedQuery,
	SnippetFolder,
	DatabaseConnectResult,
	DataFileSourceEntry,
	ImportFilesIntoDuckDbResult,
	SaveDataFileSessionResult
} from '@studio/lib/bindings'
import type { QueryRowSource } from './query-row-source'

export type AdapterResult<T> =
	| {
			ok: true
			data: T
	  }
	| {
			ok: false
			error: string
			/** Set when the database proved that a failed insert saved no rows. */
			savedNothing?: boolean
	  }

export function getAdapterError<T>(result: AdapterResult<T>): string {
	return 'error' in result ? result.error : 'Unknown adapter error'
}

export type QueryResult = {
	rows: Record<string, unknown>[]
	rowSource?: QueryRowSource
	columns: string[]
	columnDefinitions?: ColumnDefinition[]
	rowCount: number
	executionTime?: number
	error?: string
}
import type { Connection } from '@studio/features/connections/types'

export type ExecuteQueryOptions = {
	/** Called with the backend statement ids as soon as the query starts, so the caller can cancel just those statements. */
	onStarted?: (queryIds: number[]) => void
	onRows?: (result: QueryResult) => void
	/**
	 * Called once a query is still running past the slow-query threshold (30s).
	 * When provided (or when `waitUntilSettled` is true), the adapter keeps
	 * waiting for completion or cancellation instead of abandoning the running
	 * statement.
	 */
	onSlow?: (elapsedMs: number) => void
	/** Keep waiting past 30s until the statement completes, errors, or is cancelled. */
	waitUntilSettled?: boolean
}

/**
 * Everything the shell needs before it can paint, in one round-trip. Mirrors
 * the Rust `bootstrap` command; the mock adapter answers the same shape so
 * browser mode and the perf harness exercise the same path.
 */
export type BootstrapSnapshot = {
	connections: Connection[]
	/** The raw settings document, or null when the user has never saved one. */
	settings: string | null
	savedQueries: SavedQuery[]
	snippets: SavedQuery[]
	snippetFolders: SnippetFolder[]
	schemas: Array<{ connectionId: string; schema: DatabaseSchema }>
}

export type CellWrite = {
	primaryKeyValue: JsonValue
	columnName: string
	newValue: JsonValue
}

export type DataAdapter = {
	/** Finds the table a Postgres result came from: by OID when the server sent one, else by the name in the query. */
	resolvePostgresRelation(
		connectionId: string,
		tableOid: number | null,
		identifier: string,
		key: string
	): Promise<AdapterResult<PostgresRelation>>
	/** Edits one cell or deletes one row of a SQL result, or changes nothing when that row is no longer there as shown. */
	writeResultRow(connectionId: string, write: ResultWrite): Promise<AdapterResult<MutationResult>>
	bootstrap(): Promise<AdapterResult<BootstrapSnapshot>>
	getConnections(): Promise<AdapterResult<Connection[]>>
	addConnection(name: string, databaseType: DatabaseInfo): Promise<AdapterResult<Connection>>
	updateConnection(
		id: string,
		name: string,
		databaseType: DatabaseInfo,
		clearPassword?: boolean
	): Promise<AdapterResult<Connection>>
	removeConnection(id: string): Promise<AdapterResult<void>>

	connectToDatabase(connectionId: string): Promise<AdapterResult<DatabaseConnectResult>>
	disconnectFromDatabase(connectionId: string): Promise<AdapterResult<void>>
	testConnection(connectionId: string): Promise<AdapterResult<boolean>>

	getDataFileSourceStatus(connectionId: string): Promise<AdapterResult<DataFileSourceEntry[]>>
	retryDataFileRegistration(connectionId: string): Promise<AdapterResult<DatabaseConnectResult>>
	saveDataFileSessionAsDuckdb(
		connectionId: string,
		destinationPath: string,
		overwrite: boolean
	): Promise<AdapterResult<SaveDataFileSessionResult>>
	importFilesIntoDuckdb(
		connectionId: string,
		filePaths: string[]
	): Promise<AdapterResult<ImportFilesIntoDuckDbResult>>

	getSchema(connectionId: string): Promise<AdapterResult<DatabaseSchema>>

	fetchTableData(
		connectionId: string,
		tableName: string,
		page: number,
		pageSize: number,
		sort?: SortDescriptor,
		filters?: FilterDescriptor[],
		conjunction?: FilterConjunction,
		filterGroup?: FilterGroup
	): Promise<AdapterResult<TableData>>

	executeQuery(
		connectionId: string,
		query: string,
		options?: ExecuteQueryOptions
	): Promise<AdapterResult<QueryResult>>
	cancelActiveQuery(connectionId: string): Promise<void>
	cancelQueries(queryIds: number[]): Promise<void>

	updateCell(
		connectionId: string,
		tableName: string,
		primaryKeyColumn: string,
		primaryKeyValue: JsonValue,
		columnName: string,
		newValue: JsonValue
	): Promise<AdapterResult<MutationResult>>

	updateCells(
		connectionId: string,
		tableName: string,
		primaryKeyColumn: string,
		cells: CellWrite[]
	): Promise<AdapterResult<MutationResult>>

	deleteRows(
		connectionId: string,
		tableName: string,
		primaryKeyColumn: string,
		primaryKeyValues: JsonValue[]
	): Promise<AdapterResult<MutationResult>>

	insertRows(
		connectionId: string,
		tableName: string,
		rows: Record<string, JsonValue>[]
	): Promise<AdapterResult<MutationResult>>

	duplicateRows(
		connectionId: string,
		tableName: string,
		primaryKeyColumn: string,
		primaryKeyValues: JsonValue[]
	): Promise<AdapterResult<MutationResult>>

	insertRow(
		connectionId: string,
		tableName: string,
		rowData: Record<string, JsonValue>
	): Promise<AdapterResult<MutationResult>>

	getQueryHistory(
		connectionId: string,
		limit?: number
	): Promise<AdapterResult<QueryHistoryEntry[]>>

	// Schema Management
	getDatabaseDDL(connectionId: string): Promise<AdapterResult<string>>
	executeBatch(connectionId: string, statements: string[]): Promise<AdapterResult<void>>
	dropTable(connectionId: string, tableName: string): Promise<AdapterResult<void>>
	dropColumn(
		connectionId: string,
		tableName: string,
		columnName: string
	): Promise<AdapterResult<void>>

	// Script/Snippet management
	getScripts(connectionId: string | null): Promise<AdapterResult<SavedQuery[]>>
	saveScript(
		name: string,
		content: string,
		connectionId: string | null,
		description?: string | null,
		folderId?: number | null
	): Promise<AdapterResult<number>>

	updateScript(
		id: number,
		name: string,
		content: string,
		connectionId: string | null,
		description?: string | null,
		folderId?: number | null
	): Promise<AdapterResult<void>>

	deleteScript(id: number): Promise<AdapterResult<void>>

	// Snippet Folder Management
	getSnippetFolders(): Promise<AdapterResult<SnippetFolder[]>>
	createSnippetFolder(name: string, parentId?: number | null): Promise<AdapterResult<number>>
	updateSnippetFolder(id: number, name: string): Promise<AdapterResult<void>>
	deleteSnippetFolder(id: number): Promise<AdapterResult<void>>
}

export type DataProviderContextValue = {
	adapter: DataAdapter
	isTauri: boolean
	isReady: boolean
}
