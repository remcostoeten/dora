import type {
	TableData,
	SortDescriptor,
	FilterCondition,
	FilterConjunction,
	FilterDescriptor,
	FilterGroup,
	ColumnDefinition
} from '@studio/features/database-studio/types'
import { isFilterGroup } from '@studio/features/database-studio/types'
import type {
	ConnectionInfo,
	DatabaseSchema,
	MutationResult,
	QueryHistoryEntry,
	JsonValue,
	TableInfo,
	DatabaseInfo,
	SavedQuery
} from '@studio/lib/bindings'
import { MOCK_CONNECTIONS, MOCK_SCHEMAS, MOCK_TABLE_DATA, MOCK_SCRIPTS } from '../mock-data'
import type {
	CellWrite,
	AdapterResult,
	BootstrapSnapshot,
	DataAdapter,
	ExecuteQueryOptions,
	QueryResult
} from '../types'
import { BufferedQueryRowSource, QUERY_PAGE_SIZE } from '../query-row-source'
import { getTableRefId, getTableRefParts } from '@studio/shared/utils/table-ref'
import { areValuesEqual } from '@studio/shared/utils/value-equality'
import { extractMutationSourceTable } from '@studio/features/sql-console/query-target'

type InMemoryStore = {
	tables: Record<string, Record<string, unknown>[]>
	nextId: Record<string, number>
	connections: ConnectionInfo[]
	scripts: SavedQuery[]
}

let store: InMemoryStore = {
	tables: {},
	nextId: {},
	connections: [],
	scripts: []
}
let nextMockQueryId = 1

const STORAGE_KEY = 'dora_demo_store'
const LEGACY_WELCOME_QUERY = "SELECT 'Hello from Mock Adapter!' as message;"

function normalizeStoredStore(saved: unknown): InMemoryStore | null {
	if (!saved || typeof saved !== 'object') return null

	const maybe = saved as Partial<InMemoryStore> & { tables?: unknown; nextId?: unknown }
	if (!maybe.tables || typeof maybe.tables !== 'object') return null

	const tableEntries = Object.entries(maybe.tables as Record<string, unknown>)
	if (tableEntries.length === 0) return null

	let totalRows = 0
	const tables: Record<string, Record<string, unknown>[]> = {}

	for (const [key, value] of tableEntries) {
		if (!Array.isArray(value)) continue
		tables[key] = value as Record<string, unknown>[]
		totalRows += value.length
	}

	// If everything is empty, treat it as corrupted/uninitialized and reseed.
	if (totalRows === 0) return null

	const nextIdRaw =
		maybe.nextId && typeof maybe.nextId === 'object'
			? (maybe.nextId as Record<string, unknown>)
			: {}
	const nextId: Record<string, number> = {}

	for (const key of Object.keys(tables)) {
		const n = nextIdRaw[key]
		nextId[key] = typeof n === 'number' && Number.isFinite(n) ? n : tables[key].length + 1
	}

	return {
		tables,
		nextId,
		connections: Array.isArray(maybe.connections) ? maybe.connections : [],
		scripts: Array.isArray(maybe.scripts) ? maybe.scripts : []
	}
}

function loadFromStorage(): InMemoryStore | null {
	try {
		if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
			return null
		}
		const data = localStorage.getItem(STORAGE_KEY)
		if (!data) return null

		const parsed = JSON.parse(data)
		return normalizeStoredStore(parsed)
	} catch {
		return null
	}
}

function saveToStorage() {
	try {
		if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
			return
		}
		localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
	} catch {}
}

/**
 * @name forgetStoredCredentials
 * @description Keeps only the demo connections, with their own details. Older versions stored every connection a visitor added in plain text, password included.
 * @example
 * store.connections = forgetStoredCredentials(saved.connections)
 */
export function forgetStoredCredentials(connections: ConnectionInfo[]): ConnectionInfo[] {
	return connections.flatMap((connection) => {
		const demo = MOCK_CONNECTIONS.find(({ id }) => id === connection.id)
		return demo ? [{ ...connection, database_type: demo.database_type }] : []
	})
}

function removeStoredBackups() {
	if (typeof localStorage === 'undefined') return
	try {
		for (const key of Object.keys(localStorage)) {
			if (key.startsWith(`${STORAGE_KEY}_backup_`)) localStorage.removeItem(key)
		}
	} catch (error) {
		console.warn('Old demo backups could not be removed:', error)
	}
}

function initializeStore() {
	removeStoredBackups()
	const saved = loadFromStorage()
	if (saved) {
		store = { ...saved, connections: forgetStoredCredentials(saved.connections) }

		// Merge in any newly added mock tables (e.g., after an update).
		Object.keys(MOCK_TABLE_DATA).forEach(function (key) {
			if (!store.tables[key]) {
				const data = MOCK_TABLE_DATA[key as keyof typeof MOCK_TABLE_DATA]
				store.tables[key] = JSON.parse(JSON.stringify(data))
			}
			if (typeof store.nextId[key] !== 'number') {
				store.nextId[key] = store.tables[key].length + 1
			}
		})

		// If scripts were never saved, seed them.
		if (store.scripts.length === 0) {
			store.scripts = JSON.parse(JSON.stringify(MOCK_SCRIPTS))
		}

		store.scripts = store.scripts.map(function (script) {
			if (script.query_text !== LEGACY_WELCOME_QUERY) return script
			const current = MOCK_SCRIPTS.find(function (seed) {
				return seed.id === script.id
			})
			return current ? { ...script, query_text: current.query_text } : script
		})

		saveToStorage()
		return
	}

	store = { tables: {}, nextId: {}, connections: [], scripts: [] }

	Object.keys(MOCK_TABLE_DATA).forEach(function (key) {
		const data = MOCK_TABLE_DATA[key as keyof typeof MOCK_TABLE_DATA]
		store.tables[key] = JSON.parse(JSON.stringify(data))
		store.nextId[key] = data.length + 1
	})

	store.scripts = JSON.parse(JSON.stringify(MOCK_SCRIPTS))
	saveToStorage()
}

initializeStore()

function ok<T>(data: T): AdapterResult<T> {
	return { ok: true, data }
}

function err<T>(error: string): AdapterResult<T> {
	return { ok: false, error }
}

/** Evaluates a single leaf condition against a row (mock in-memory filtering). */
function evalCondition(row: Record<string, unknown>, f: FilterCondition): boolean {
	const val = row[f.column]
	const target = f.value
	switch (f.operator) {
		case 'eq':
			return val === target
		case 'neq':
			return val !== target
		case 'gt':
			return Number(val) > Number(target)
		case 'gte':
			return Number(val) >= Number(target)
		case 'lt':
			return Number(val) < Number(target)
		case 'lte':
			return Number(val) <= Number(target)
		case 'contains':
		case 'ilike':
			return String(val).toLowerCase().includes(String(target).toLowerCase())
		default:
			return true
	}
}

/** Recursively evaluates a structured filter group against a row. */
function evalGroup(row: Record<string, unknown>, group: FilterGroup): boolean {
	const results = group.conditions.map(function (node) {
		return isFilterGroup(node) ? evalGroup(row, node) : evalCondition(row, node)
	})
	if (results.length === 0) return true
	return group.logic === 'OR' ? results.some(Boolean) : results.every(Boolean)
}

/** Builds a row predicate from either a structured group or a legacy flat list. */
function buildRowPredicate(
	filterGroup: FilterGroup | undefined,
	filters: FilterDescriptor[] | undefined,
	conjunction: FilterConjunction
): ((row: Record<string, unknown>) => boolean) | null {
	if (filterGroup && filterGroup.conditions.length > 0) {
		return function (row) {
			return evalGroup(row, filterGroup)
		}
	}
	if (filters && filters.length > 0) {
		const group: FilterGroup = { logic: conjunction, conditions: filters }
		return function (row) {
			return evalGroup(row, group)
		}
	}
	return null
}

function getTableLookupCandidates(tableName: string): string[] {
	const normalizedTableName = getTableRefParts(tableName).tableName
	return Array.from(new Set([tableName, normalizedTableName]))
}

// Mocked provider connections (Supabase/Neon/Turso/…) get a fresh id with no
// schema or data of its own, so the web preview borrows the demo dataset.
function resolveSchemaConnectionId(connectionId: string): string {
	return MOCK_SCHEMAS[connectionId] ? connectionId : 'demo-ecommerce-001'
}

function resolveStoreKey(connectionId: string, tableName: string): string {
	const effectiveId = resolveSchemaConnectionId(connectionId)
	const candidates = getTableLookupCandidates(tableName).map(function (candidate) {
		return `${effectiveId}:${candidate}`
	})

	const existingKey = candidates.find(function (candidate) {
		return candidate in store.tables || candidate in MOCK_TABLE_DATA
	})

	return existingKey || `${effectiveId}:${getTableRefParts(tableName).tableName}`
}

function findTableInfo(connectionId: string, tableName: string): TableInfo | undefined {
	const { schemaName, tableName: normalizedTableName } = getTableRefParts(tableName)
	const schema = MOCK_SCHEMAS[resolveSchemaConnectionId(connectionId)]

	return schema?.tables.find(function (table) {
		if (table.name !== normalizedTableName) {
			return false
		}

		if (!schemaName) {
			return true
		}

		return table.schema === schemaName
	})
}

function copySchema(schema: DatabaseSchema): DatabaseSchema {
	return {
		...schema,
		tables: schema.tables.map(function (table) {
			return { ...table }
		})
	}
}

const QUOTED_NAME = '"((?:[^"]|"")+)"'
const QUOTED_TABLE = `(?:${QUOTED_NAME}\\.)?${QUOTED_NAME}`
const RENAME_TABLE = new RegExp(`^ALTER TABLE ${QUOTED_TABLE} RENAME TO ${QUOTED_NAME}$`)
const ADD_COLUMN = new RegExp(
	`^ALTER TABLE ${QUOTED_TABLE} ADD COLUMN ${QUOTED_NAME} (.+?)( NOT NULL)?(?: DEFAULT (.+))?$`
)
const DELETE_ROWS = new RegExp(`^DELETE FROM ${QUOTED_TABLE}$`)
const DROP_TABLE = new RegExp(`^DROP TABLE IF EXISTS ${QUOTED_TABLE}$`)

function unquoteName(name: string): string {
	return name.replace(/""/g, '"')
}

function parseDefault(sql: string | undefined): JsonValue {
	if (!sql || /^null$/i.test(sql)) return null
	const text = /^'(.*)'$/.exec(sql)
	if (text) return text[1].replace(/''/g, "'")
	const value = Number(sql)
	return Number.isNaN(value) ? sql : value
}

function renameMockTable(connectionId: string, name: string, newName: string): string | null {
	const table = findTableInfo(connectionId, name)
	if (!table) return `no such table: ${name}`
	if (findTableInfo(connectionId, newName)) {
		return `there is already another table or index with this name: ${newName}`
	}
	const key = resolveStoreKey(connectionId, name)
	const newKey = `${resolveSchemaConnectionId(connectionId)}:${newName}`
	store.tables[newKey] = store.tables[key] ?? []
	store.nextId[newKey] = store.nextId[key] ?? store.tables[newKey].length + 1
	delete store.tables[key]
	delete store.nextId[key]
	table.name = newName
	return null
}

function addMockColumn(
	connectionId: string,
	name: string,
	column: { name: string; type: string; nullable: boolean; defaultSql?: string }
): string | null {
	const table = findTableInfo(connectionId, name)
	if (!table) return `no such table: ${name}`
	if (
		table.columns.some(function (existing) {
			return existing.name === column.name
		})
	) {
		return `duplicate column name: ${column.name}`
	}
	if (!column.nullable && !column.defaultSql) {
		return 'Cannot add a NOT NULL column with default value NULL'
	}
	table.columns = [
		...table.columns,
		{
			name: column.name,
			data_type: column.type,
			is_nullable: column.nullable,
			default_value: column.defaultSql ?? null
		}
	]
	const value = parseDefault(column.defaultSql)
	const key = resolveStoreKey(connectionId, name)
	store.tables[key] = (store.tables[key] ?? []).map(function (row) {
		return { ...row, [column.name]: value }
	})
	return null
}

import type { Connection } from '@studio/features/connections/types'
import { backendToFrontendConnection } from '@studio/features/connections/utils/mapping'

/**
 * Counts adapter calls by method name on `window`, so the performance harness
 * can assert the contract's "zero IPC on a cached table switch" literally
 * rather than inferring it from a timing. Mock-only: the demo adapter is the
 * harness's target, and nothing ships this counter to the desktop app.
 */
export function withCallCounter(adapter: DataAdapter): DataAdapter {
	if (typeof window === 'undefined') return adapter

	const counts: Record<string, number> = {}
	;(window as unknown as { __doraAdapterCalls: Record<string, number> }).__doraAdapterCalls =
		counts

	return new Proxy(adapter, {
		get(target, property: string, receiver) {
			const value = Reflect.get(target, property, receiver)
			if (typeof value !== 'function') return value
			return function counted(...args: unknown[]) {
				counts[property] = (counts[property] ?? 0) + 1
				return (value as (...callArgs: unknown[]) => unknown).apply(target, args)
			}
		}
	})
}

export function createMockAdapter(): DataAdapter {
	return withCallCounter(buildMockAdapter())
}

/**
 * @name buildMockAdapter
 * @description The in-memory demo adapter without the call counter, so the PGlite adapter can reuse its connection, snippet and bootstrap methods.
 * @example
 * const base = buildMockAdapter()
 */
export function buildMockAdapter(): DataAdapter {
	return {
		async bootstrap(): Promise<AdapterResult<BootstrapSnapshot>> {
			if (store.connections.length === 0 && MOCK_CONNECTIONS.length > 0) {
				store.connections = [...MOCK_CONNECTIONS]
			}

			// Mock mode has every schema in hand, so it can seed the schema slice
			// the way a warm backend cache would.
			const schemas = store.connections.flatMap(function (connection) {
				const schema = MOCK_SCHEMAS[resolveSchemaConnectionId(connection.id)]
				return schema ? [{ connectionId: connection.id, schema: copySchema(schema) }] : []
			})

			return ok({
				connections: store.connections.map(backendToFrontendConnection),
				settings: window.localStorage.getItem('ui_settings'),
				savedQueries: store.scripts.filter(function (script) {
					return !script.is_snippet
				}),
				snippets: store.scripts.filter(function (script) {
					return script.is_snippet
				}),
				snippetFolders: [],
				schemas
			})
		},

		async getConnections(): Promise<AdapterResult<Connection[]>> {
			// Use stored connections which might include added ones
			if (store.connections.length === 0 && MOCK_CONNECTIONS.length > 0) {
				store.connections = [...MOCK_CONNECTIONS]
			}
			return ok(store.connections.map(backendToFrontendConnection))
		},

		async addConnection(
			name: string,
			databaseType: DatabaseInfo
		): Promise<AdapterResult<Connection>> {
			const newConn: ConnectionInfo = {
				id: 'mock-conn-' + Date.now(),
				name,
				database_type: databaseType,
				connected: false,
				last_connected_at: null,
				created_at: Date.now(),
				updated_at: Date.now(),
				pin_hash: null,
				favorite: false,
				color: null,
				sort_order: store.connections.length
			}
			store.connections.push(newConn)
			saveToStorage()
			return ok(backendToFrontendConnection(newConn))
		},

		async updateConnection(
			id: string,
			name: string,
			databaseType: DatabaseInfo,
			_clearPassword = false
		): Promise<AdapterResult<Connection>> {
			const idx = store.connections.findIndex(function (c) {
				return c.id === id
			})
			if (idx === -1) {
				return err('Connection not found')
			}
			const updated = {
				...store.connections[idx],
				name,
				database_type: databaseType,
				updated_at: Date.now()
			}
			store.connections[idx] = updated
			saveToStorage()
			return ok(backendToFrontendConnection(updated))
		},

		async removeConnection(id: string): Promise<AdapterResult<void>> {
			store.connections = store.connections.filter(function (c) {
				return c.id !== id
			})
			saveToStorage()
			return ok(undefined)
		},

		async connectToDatabase(connectionId: string) {
			const conn =
				MOCK_CONNECTIONS.find(function (c) {
					return c.id === connectionId
				}) ??
				store.connections.find(function (c) {
					return c.id === connectionId
				})
			if (!conn) {
				return err('Connection not found')
			}
			return ok({ connected: true, fileSources: null, error: null })
		},

		async getDataFileSourceStatus(connectionId: string) {
			const conn = MOCK_CONNECTIONS.find(function (c) {
				return c.id === connectionId
			})
			if (!conn?.fileSources?.length) {
				return ok([])
			}
			return ok(
				conn.fileSources.map(function (path, index) {
					return {
						path,
						viewName: `mock_view_${index + 1}`,
						fileType: 'CSV',
						status: 'active' as const,
						error: null
					}
				})
			)
		},

		async retryDataFileRegistration(connectionId: string) {
			const conn = MOCK_CONNECTIONS.find(function (c) {
				return c.id === connectionId
			})
			if (!conn?.fileSources?.length) {
				return ok({ connected: true, fileSources: [], error: null })
			}
			const entries = conn.fileSources.map(function (path, index) {
				return {
					path,
					viewName: `mock_view_${index + 1}`,
					fileType: 'CSV',
					status: 'active' as const,
					error: null
				}
			})
			return ok({ connected: true, fileSources: entries, error: null })
		},

		async saveDataFileSessionAsDuckdb(
			connectionId: string,
			destinationPath: string,
			overwrite: boolean
		) {
			const conn = MOCK_CONNECTIONS.find(function (c) {
				return c.id === connectionId
			})
			if (!conn?.fileSources?.length) {
				return err('Connection is not a DuckDB data-file session')
			}

			return ok({
				path: destinationPath,
				tables: conn.fileSources.map(function (path, index) {
					return {
						name: `mock_view_${index + 1}`,
						sourcePath: path,
						rowCount: 1
					}
				}),
				skipped: [],
				warnings: overwrite ? ['Mock save replaced an existing file'] : []
			})
		},

		async importFilesIntoDuckdb(connectionId: string, filePaths: string[]) {
			const conn = MOCK_CONNECTIONS.find(function (c) {
				return c.id === connectionId
			})
			if (!conn || conn.type !== 'duckdb' || conn.fileSources?.length) {
				return err('Import files is only available for native DuckDB database connections')
			}
			if (filePaths.length === 0) {
				return err('At least one file path is required')
			}

			return ok({
				tables: filePaths.map(function (path, index) {
					return {
						name: `imported_${index + 1}`,
						sourcePath: path,
						fileType: 'CSV',
						rowCount: 1
					}
				}),
				failed: [],
				warnings: []
			})
		},

		async disconnectFromDatabase(_connectionId: string): Promise<AdapterResult<void>> {
			return ok(undefined)
		},

		async testConnection(_connectionId: string): Promise<AdapterResult<boolean>> {
			return ok(true)
		},

		async resolvePostgresRelation(connectionId, _tableOid, identifier, key) {
			const schema = MOCK_SCHEMAS[resolveSchemaConnectionId(connectionId)]
			const table = schema?.tables.find(({ name, schema }) => {
				const quoted = '"' + name.replace(/"/g, '""') + '"'
				return (
					identifier === quoted ||
					identifier === '"' + schema.replace(/"/g, '""') + '".' + quoted
				)
			})
			const keyIndex = table?.columns.findIndex((column) => column.name === key) ?? -1
			if (!table || keyIndex === -1) return err('Table not found')
			return ok({
				schema: table.schema,
				name: table.name,
				kind: 'r',
				has_children: false,
				table_oid: 1,
				key_number: keyIndex + 1
			})
		},

		async writeResultRow(connectionId, write) {
			const tableName = getTableRefId({ schema: write.schema, name: write.table })
			const rows = store.tables[resolveStoreKey(connectionId, tableName)] ?? []
			const matches = rows.filter(
				(row) => String(row[write.key_column]) === String(write.key.value)
			)
			const { edit } = write
			const isUnchanged =
				!edit?.previous || areValuesEqual(matches[0]?.[edit.column], edit.previous.value)
			if (matches.length !== 1 || !isUnchanged)
				return ok({ success: false, affected_rows: 0, message: null })
			const key = matches[0][write.key_column] as JsonValue
			if (edit)
				return this.updateCell(
					connectionId,
					tableName,
					write.key_column,
					key,
					edit.column,
					edit.value
				)
			return this.deleteRows(connectionId, tableName, write.key_column, [key])
		},

		async getSchema(connectionId: string): Promise<AdapterResult<DatabaseSchema>> {
			const schema = MOCK_SCHEMAS[resolveSchemaConnectionId(connectionId)]
			if (!schema) {
				return err('Schema not found for connection')
			}
			return ok(copySchema(schema))
		},

		async executeBatch(
			connectionId: string,
			statements: string[]
		): Promise<AdapterResult<void>> {
			for (const statement of statements) {
				const rename = RENAME_TABLE.exec(statement)
				const addColumn = ADD_COLUMN.exec(statement)
				const deleteRows = DELETE_ROWS.exec(statement)
				const dropTable = DROP_TABLE.exec(statement)
				let error: string | null = null
				if (rename) {
					error = renameMockTable(
						connectionId,
						unquoteName(rename[2]),
						unquoteName(rename[3])
					)
				} else if (addColumn) {
					error = addMockColumn(connectionId, unquoteName(addColumn[2]), {
						name: unquoteName(addColumn[3]),
						type: addColumn[4],
						nullable: !addColumn[5],
						defaultSql: addColumn[6]
					})
				} else if (deleteRows) {
					const name = unquoteName(deleteRows[2])
					const table = findTableInfo(connectionId, name)
					if (table) {
						store.tables[resolveStoreKey(connectionId, name)] = []
						table.row_count_estimate = 0
					} else {
						error = `no such table: ${name}`
					}
				} else if (dropTable) {
					await this.dropTable(connectionId, unquoteName(dropTable[2]))
				} else {
					error = 'The demo database cannot run this statement.'
				}
				if (error) return err(error)
			}
			saveToStorage()
			return ok(undefined)
		},

		async dropTable(connectionId: string, tableName: string): Promise<AdapterResult<void>> {
			// Remove table data from store
			const key = resolveStoreKey(connectionId, tableName)
			delete store.tables[key]
			delete store.nextId[key]

			// Remove from schema
			const { schemaName, tableName: normalizedTableName } = getTableRefParts(tableName)
			const schema = MOCK_SCHEMAS[connectionId]
			if (schema) {
				schema.tables = schema.tables.filter(function (t) {
					if (t.name !== normalizedTableName) {
						return true
					}

					if (!schemaName) {
						return false
					}

					return t.schema !== schemaName
				})
			}

			saveToStorage()
			return ok(undefined)
		},

		async dropColumn(
			connectionId: string,
			tableName: string,
			columnName: string
		): Promise<AdapterResult<void>> {
			const { schemaName, tableName: normalizedTableName } = getTableRefParts(tableName)
			const schema = MOCK_SCHEMAS[connectionId]
			const table = schema?.tables.find(function (t) {
				if (t.name !== normalizedTableName) return false
				if (!schemaName) return true
				return t.schema === schemaName
			})

			if (!table) {
				return err('Table not found')
			}

			const columnExists = table.columns.some(function (c) {
				return c.name === columnName
			})
			if (!columnExists) {
				return err(`Column "${columnName}" not found`)
			}

			// Drop from the schema definition.
			table.columns = table.columns.filter(function (c) {
				return c.name !== columnName
			})

			// Drop the value from every stored row.
			const key = resolveStoreKey(connectionId, tableName)
			const rows = store.tables[key]
			if (rows) {
				store.tables[key] = rows.map(function (row) {
					const { [columnName]: _dropped, ...rest } = row
					return rest
				})
			}

			saveToStorage()
			return ok(undefined)
		},

		async getDatabaseDDL(connectionId: string): Promise<AdapterResult<string>> {
			return ok(`-- Mock DDL for connection ${connectionId}
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255),
    email VARCHAR(255) UNIQUE
);

CREATE TABLE posts (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255),
    content TEXT,
    user_id INTEGER REFERENCES users(id)
);`)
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
			const key = resolveStoreKey(connectionId, tableName)
			let rows = store.tables[key]

			if (!rows) {
				rows = MOCK_TABLE_DATA[key as keyof typeof MOCK_TABLE_DATA] || []
				store.tables[key] = JSON.parse(JSON.stringify(rows))
			}

			let filtered = rows.slice()

			const predicate = buildRowPredicate(filterGroup, filters, conjunction ?? 'AND')
			if (predicate) {
				filtered = filtered.filter(predicate)
			}

			if (sort) {
				filtered.sort(function (a, b) {
					const aVal = a[sort.column]
					const bVal = b[sort.column]

					let cmp = 0
					if (typeof aVal === 'number' && typeof bVal === 'number') {
						cmp = aVal - bVal
					} else {
						cmp = String(aVal).localeCompare(String(bVal))
					}

					return sort.direction === 'desc' ? -cmp : cmp
				})
			}

			const start = page * pageSize
			const paged = filtered.slice(start, start + pageSize)

			const tableInfo = findTableInfo(connectionId, tableName)

			const columns: ColumnDefinition[] = tableInfo
				? tableInfo.columns.map(function (c) {
						return {
							name: c.name,
							type: c.data_type,
							nullable: c.is_nullable,
							primaryKey: c.is_primary_key || false
						}
					})
				: Object.keys(paged[0] || {}).map(function (k) {
						return { name: k, type: 'unknown', nullable: true, primaryKey: k === 'id' }
					})

			return ok({
				columns,
				rows: paged,
				totalCount: filtered.length,
				executionTime: Math.floor(Math.random() * 50) + 10
			})
		},

		async executeQuery(
			connectionId: string,
			query: string,
			options?: ExecuteQueryOptions
		): Promise<AdapterResult<QueryResult>> {
			const startTime = Date.now()
			options?.onStarted?.([nextMockQueryId++])

			const tableName = extractMutationSourceTable(query)

			if (!tableName) {
				if (!query.includes('db.') && !query.toUpperCase().includes('SELECT')) {
					return ok({
						rows: [],
						columns: [],
						rowCount: 0,
						executionTime: Date.now() - startTime,
						error: 'Invalid query syntax. Use Drizzle ORM or SQL syntax.'
					})
				}
				return ok({
					rows: [],
					columns: [],
					rowCount: 0,
					executionTime: Date.now() - startTime
				})
			}

			const key = resolveStoreKey(connectionId, tableName)
			let rows = store.tables[key] || []

			// Handle aggregate queries (COUNT, SUM, AVG, etc.)
			const countMatch = query.match(/SELECT\s+COUNT\s*\(\s*\*?\s*\)/i)
			if (countMatch) {
				return ok({
					rows: [{ count: rows.length }],
					columns: ['count'],
					rowCount: 1,
					executionTime: Date.now() - startTime
				})
			}

			// Parse LIMIT from SQL or Drizzle syntax
			const sqlLimitMatch = query.match(/LIMIT\s+(\d+)/i)
			const drizzleLimitMatch = query.match(/\.limit\(\s*(\d+)\s*\)/)
			const limit = sqlLimitMatch
				? parseInt(sqlLimitMatch[1], 10)
				: drizzleLimitMatch
					? parseInt(drizzleLimitMatch[1], 10)
					: 50

			// Parse OFFSET from SQL or Drizzle syntax
			const sqlOffsetMatch = query.match(/OFFSET\s+(\d+)/i)
			const drizzleOffsetMatch = query.match(/\.offset\(\s*(\d+)\s*\)/)
			const offset = sqlOffsetMatch
				? parseInt(sqlOffsetMatch[1], 10)
				: drizzleOffsetMatch
					? parseInt(drizzleOffsetMatch[1], 10)
					: 0

			const slicedRows = rows.slice(offset, offset + limit)
			const columns = Object.keys(slicedRows[0] || rows[0] || {})
			const { tableName: table } = getTableRefParts(tableName)
			const columnDefinitions = columns.map((name) => ({
				name,
				type: 'unknown',
				nullable: true,
				primaryKey: name === 'id',
				origin: { sqlite: { database: 'main', table, column: name } }
			}))
			const pageCount = Math.ceil(slicedRows.length / QUERY_PAGE_SIZE)
			const rowSource = new BufferedQueryRowSource(
				columnDefinitions,
				pageCount,
				async (pageIndex) =>
					slicedRows.slice(
						pageIndex * QUERY_PAGE_SIZE,
						(pageIndex + 1) * QUERY_PAGE_SIZE
					) as JsonValue
			)
			if (pageCount > 0) rowSource.push(0, slicedRows.slice(0, QUERY_PAGE_SIZE) as JsonValue)
			options?.onRows?.({
				rows: slicedRows.slice(0, QUERY_PAGE_SIZE),
				rowSource,
				columns,
				columnDefinitions,
				rowCount: slicedRows.length,
				executionTime: Date.now() - startTime
			})

			return ok({
				rows: slicedRows.slice(0, QUERY_PAGE_SIZE),
				rowSource,
				columns,
				columnDefinitions,
				rowCount: rows.length,
				executionTime: Date.now() - startTime
			})
		},

		async cancelActiveQuery(_connectionId: string): Promise<void> {
			// no-op in mock adapter
		},

		async cancelQueries(_queryIds: number[]): Promise<void> {
			// no-op in mock adapter
		},

		async updateCell(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValue: JsonValue,
			columnName: string,
			newValue: JsonValue
		): Promise<AdapterResult<MutationResult>> {
			const key = resolveStoreKey(connectionId, tableName)
			const rows = store.tables[key]

			if (!rows) {
				return err('Table not found')
			}

			let updated = 0
			rows.forEach(function (row) {
				if (row[primaryKeyColumn] === primaryKeyValue) {
					row[columnName] = newValue
					updated++
				}
			})

			if (updated > 0) {
				saveToStorage()
			}

			return ok({
				success: updated > 0,
				affected_rows: updated,
				message: updated > 0 ? 'Cell updated' : 'No matching row found'
			})
		},

		async updateCells(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			cells: CellWrite[]
		): Promise<AdapterResult<MutationResult>> {
			const rows = store.tables[resolveStoreKey(connectionId, tableName)]
			if (!rows) {
				return err('Table not found')
			}

			const rowsByKey = new Map(rows.map((row) => [row[primaryKeyColumn], row]))
			const targets = cells.map((cell) => rowsByKey.get(cell.primaryKeyValue))
			if (targets.some((row) => !row)) {
				return ok({
					success: false,
					affected_rows: 0,
					message: 'One of the rows no longer exists, so nothing was saved.'
				})
			}
			cells.forEach((cell, index) => {
				const row = targets[index]
				if (row) row[cell.columnName] = cell.newValue
			})
			saveToStorage()

			return ok({
				success: true,
				affected_rows: cells.length,
				message: `${cells.length} cell(s) updated`
			})
		},

		async insertRows(
			connectionId: string,
			tableName: string,
			rows: Record<string, JsonValue>[]
		): Promise<AdapterResult<MutationResult>> {
			const key = resolveStoreKey(connectionId, tableName)
			if (!store.tables[key]) {
				store.tables[key] = []
				store.nextId[key] = 1
			}

			for (const rowData of rows) {
				store.tables[key].push({ ...rowData, id: store.nextId[key]++ })
			}
			saveToStorage()

			return ok({
				success: true,
				affected_rows: rows.length,
				message: rows.length + ' row(s) inserted'
			})
		},

		async duplicateRows(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValues: JsonValue[]
		): Promise<AdapterResult<MutationResult>> {
			const key = resolveStoreKey(connectionId, tableName)
			const rows = store.tables[key] ?? []
			const copies = rows.filter((row) =>
				primaryKeyValues.includes(row[primaryKeyColumn] as JsonValue)
			)
			for (const row of copies) {
				rows.push({ ...row, [primaryKeyColumn]: store.nextId[key]++ })
			}
			saveToStorage()

			return ok({
				success: copies.length === primaryKeyValues.length,
				affected_rows: copies.length,
				message: `${copies.length} of ${primaryKeyValues.length} row(s) inserted`
			})
		},

		async deleteRows(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValues: JsonValue[]
		): Promise<AdapterResult<MutationResult>> {
			const key = resolveStoreKey(connectionId, tableName)
			const rows = store.tables[key]

			if (!rows) {
				return err('Table not found')
			}

			const before = rows.length
			store.tables[key] = rows.filter(function (row) {
				return !primaryKeyValues.includes(row[primaryKeyColumn] as JsonValue)
			})
			const deleted = before - store.tables[key].length

			if (deleted > 0) {
				saveToStorage()
			}

			return ok({
				success: true,
				affected_rows: deleted,
				message: deleted + ' row(s) deleted'
			})
		},

		async insertRow(
			connectionId: string,
			tableName: string,
			rowData: Record<string, JsonValue>
		): Promise<AdapterResult<MutationResult>> {
			const key = resolveStoreKey(connectionId, tableName)

			if (!store.tables[key]) {
				store.tables[key] = []
				store.nextId[key] = 1
			}

			const newRow = { ...rowData, id: store.nextId[key]++ }
			store.tables[key].push(newRow)
			saveToStorage()

			return ok({
				success: true,
				affected_rows: 1,
				message: 'Row inserted with id ' + newRow.id
			})
		},

		async getQueryHistory(
			connectionId: string,
			limit?: number
		): Promise<AdapterResult<QueryHistoryEntry[]>> {
			const mockHistory: QueryHistoryEntry[] = [
				{
					id: 1,
					connection_id: connectionId,
					query_text: 'SELECT * FROM customers LIMIT 50',
					executed_at: Date.now() - 60000,
					duration_ms: 45,
					status: 'success',
					row_count: 50,
					error_message: null
				},
				{
					id: 2,
					connection_id: connectionId,
					query_text: "SELECT * FROM orders WHERE status = 'pending'",
					executed_at: Date.now() - 120000,
					duration_ms: 32,
					status: 'success',
					row_count: 15,
					error_message: null
				}
			]

			return ok(mockHistory.slice(0, limit || 10))
		},

		async getScripts(connectionId: string | null): Promise<AdapterResult<SavedQuery[]>> {
			const filtered = connectionId
				? store.scripts.filter(function (s) {
						return s.connection_id === connectionId
					})
				: store.scripts
			return ok(filtered)
		},

		async saveScript(
			name: string,
			content: string,
			connectionId: string | null,
			description?: string | null,
			folderId?: number | null
		): Promise<AdapterResult<number>> {
			const id = Math.max(...store.scripts.map((s) => s.id), 0) + 1
			const newScript: SavedQuery = {
				id,
				name,
				query_text: content,
				description: description || null,
				connection_id: connectionId,
				tags: null,
				category: null,
				created_at: Date.now(),
				updated_at: Date.now(),
				favorite: false,
				is_snippet: true,
				is_system: false,
				language: 'sql',
				folder_id: folderId ?? null
			}

			store.scripts.push(newScript)
			saveToStorage()
			return ok(id)
		},

		async updateScript(
			id: number,
			name: string,
			content: string,
			connectionId: string | null,
			description?: string | null,
			folderId?: number | null
		): Promise<AdapterResult<void>> {
			const idx = store.scripts.findIndex(function (s) {
				return s.id === id
			})
			if (idx === -1) return err('Script not found')

			store.scripts[idx] = {
				...store.scripts[idx],
				name,
				query_text: content,
				description: description || store.scripts[idx].description,
				connection_id: connectionId,
				updated_at: Date.now(),
				folder_id: folderId ?? store.scripts[idx].folder_id
			}
			saveToStorage()
			return ok(undefined)
		},

		async deleteScript(id: number): Promise<AdapterResult<void>> {
			store.scripts = store.scripts.filter(function (s) {
				return s.id !== id
			})
			saveToStorage()
			return ok(undefined)
		},

		// Snippet Folder Management
		async getSnippetFolders() {
			return ok([])
		},

		async createSnippetFolder(_name: string, _parentId?: number | null) {
			return ok(Math.floor(Math.random() * 1000))
		},

		async updateSnippetFolder(_id: number, _name: string) {
			return ok(undefined)
		},

		async deleteSnippetFolder(_id: number) {
			return ok(undefined)
		}
	}
}

export function resetMockStore() {
	try {
		if (typeof localStorage !== 'undefined') {
			localStorage.removeItem(STORAGE_KEY)
		}
	} catch {}
	initializeStore()
}
