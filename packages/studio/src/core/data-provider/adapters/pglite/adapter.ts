import type { Results } from '@electric-sql/pglite'
import type {
	ColumnDefinition,
	FilterConjunction,
	FilterDescriptor,
	FilterGroup,
	SortDescriptor,
	TableData
} from '@studio/features/database-studio/types'
import type {
	DatabaseSchema,
	JsonValue,
	MutationResult,
	PostgresRelation,
	TableInfo
} from '@studio/lib/bindings'
import { getTableRefParts } from '@studio/shared/utils/table-ref'
import { MOCK_SCHEMAS } from '../../mock-data'
import { buildWhereClauseFrom } from '../../filter-sql'
import { BufferedQueryRowSource, QUERY_PAGE_SIZE } from '../../query-row-source'
import type {
	AdapterResult,
	CellWrite,
	DataAdapter,
	ExecuteQueryOptions,
	QueryResult
} from '../../types'
import { buildMockAdapter, withCallCounter } from '../mock'
import { isNeonConnectionId, neonConnections } from '../neon/connections'
import type { PostgresDatabase } from '../postgres-database'
import { PG_DEMO_CONNECTION_IDS } from '../../demo-connection-ids'
import {
	demoRows,
	demoTables,
	isDemoDatabaseReady,
	nextTransactionId,
	openDemoDatabase
} from './database'
import { demoChangeOf, markDemoChanged } from '../../demo-state'
import {
	type DeleteSideEffects,
	readDeleteSideEffects,
	restoreDeleteSideEffects
} from './cascade-restore'
import { readLiveSchema } from './introspect'
import { quoteIdent } from './seed'

type Row = Record<string, unknown>

const TYPE_NAMES: Record<number, string> = {
	16: 'boolean',
	20: 'bigint',
	21: 'smallint',
	23: 'integer',
	25: 'text',
	114: 'json',
	700: 'real',
	701: 'double precision',
	1043: 'varchar',
	1082: 'date',
	1083: 'time',
	1114: 'timestamp',
	1184: 'timestamptz',
	1700: 'numeric',
	2950: 'uuid',
	3802: 'jsonb'
}

let nextQueryId = 1

/**
 * @name allocateQueryId
 * @description Hands out query ids that are unique across every browser adapter, so a cancel never hits another adapter's query.
 * @example
 * const queryId = allocateQueryId()
 */
export function allocateQueryId(): number {
	return nextQueryId++
}

const pendingQueries = new Map<number, string>()
const cancelledQueries = new Set<number>()
const liveSchemas = new Map<string, Promise<DatabaseSchema>>()
const deleteSideEffects = new Map<string, DeleteSideEffects>()

function liveSchema(databaseId: string, db: PostgresDatabase): Promise<DatabaseSchema> {
	let schema = liveSchemas.get(databaseId)
	if (!schema) {
		schema = readLiveSchema(db, isNeonConnectionId(databaseId) ? 'estimate' : 'exact')
		schema.catch(function () {
			liveSchemas.delete(databaseId)
		})
		liveSchemas.set(databaseId, schema)
	}
	return schema
}

/**
 * @name schemaChanged
 * @description Drops the cached schema of a database, so the next read introspects it again.
 * @example
 * schemaChanged(connectionId)
 */
export function schemaChanged(databaseId: string) {
	liveSchemas.delete(databaseId)
}

function ok<T>(data: T): AdapterResult<T> {
	return { ok: true, data }
}

function err<T>(error: string): AdapterResult<T> {
	return { ok: false, error }
}

function deletionKey(databaseId: string, tableName: string, keys: unknown[]): string {
	return JSON.stringify([databaseId, tableName, keys.map(String).sort()])
}

// Neon connections are real databases, and the side effects are read by bare table name.
function restoresDeletes(databaseId: string, tableName: string): boolean {
	const { schemaName } = getTableRefParts(tableName)
	return !isNeonConnectionId(databaseId) && (!schemaName || schemaName === 'public')
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

/**
 * @name resolveDatabaseId
 * @description Maps a connection to the Postgres database that serves it: itself for a Neon connection, a demo database otherwise, or null when the mock adapter keeps it (the SQLite blog demo). Connections the demo does not know borrow the e-commerce database, as the mock adapter does.
 * @example
 * resolveDatabaseId('demo-hr-004')
 */
export function resolveDatabaseId(connectionId: string): string | null {
	if (isNeonConnectionId(connectionId)) return connectionId
	const schemaId = MOCK_SCHEMAS[connectionId] ? connectionId : 'demo-ecommerce-001'
	return PG_DEMO_CONNECTION_IDS.includes(schemaId) ? schemaId : null
}

function findTable(databaseId: string, tableName: string): TableInfo | undefined {
	const name = getTableRefParts(tableName).tableName
	return demoTables(databaseId).find(function (table) {
		return table.name === name
	})
}

function tableRef(tableName: string): string {
	const { schemaName, tableName: name } = getTableRefParts(tableName)
	return schemaName ? `${quoteIdent(schemaName)}.${quoteIdent(name)}` : quoteIdent(name)
}

function columnsOf(table: TableInfo | undefined, rows: Row[]): ColumnDefinition[] {
	if (table) {
		return table.columns.map(function (column) {
			return {
				name: column.name,
				type: column.data_type,
				nullable: column.is_nullable,
				primaryKey: column.is_primary_key ?? false
			}
		})
	}
	return Object.keys(rows[0] ?? {}).map(function (name) {
		return { name, type: 'unknown', nullable: true, primaryKey: name === 'id' }
	})
}

/**
 * @name pgTimestamp
 * @description Renders an ISO fixture timestamp the way Postgres prints a timestamp column, so the snapshot and the database show the same text.
 * @example
 * pgTimestamp('2026-06-01T12:34:56.780Z')
 */
export function pgTimestamp(iso: string): string {
	const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(iso)
	if (!match) return iso
	const fraction = (match[3] ?? '').replace(/0+$/, '')
	return `${match[1]} ${match[2]}${fraction ? `.${fraction}` : ''}`
}

function compareValues(a: unknown, b: unknown): number {
	if (a === b) return 0
	if (a === null || a === undefined) return 1
	if (b === null || b === undefined) return -1
	const numberA = typeof a === 'number' ? a : Number(a)
	const numberB = typeof b === 'number' ? b : Number(b)
	if (!Number.isNaN(numberA) && !Number.isNaN(numberB)) return numberA - numberB
	return String(a).localeCompare(String(b))
}

/**
 * @name snapshotPage
 * @description Serves a table page straight from the seed fixtures while PGlite is still loading, so the grid never waits on WASM.
 * @example
 * snapshotPage('demo-ecommerce-001', 'products', 0, 50)
 */
export function snapshotPage(
	databaseId: string,
	tableName: string,
	page: number,
	pageSize: number,
	sort?: SortDescriptor
): TableData {
	const table = findTable(databaseId, tableName)
	const timestampColumns = (table?.columns ?? [])
		.filter(function (column) {
			return column.data_type.startsWith('timestamp')
		})
		.map(function (column) {
			return column.name
		})
	const rows = demoRows(databaseId, getTableRefParts(tableName).tableName).map(function (row) {
		if (timestampColumns.length === 0) return row
		const copy = { ...row }
		for (const column of timestampColumns) {
			if (typeof copy[column] === 'string') copy[column] = pgTimestamp(copy[column] as string)
		}
		return copy
	})
	if (sort) {
		rows.sort(function (a, b) {
			const order = compareValues(a[sort.column], b[sort.column])
			return sort.direction === 'desc' ? -order : order
		})
	}
	const start = page * pageSize
	return {
		columns: columnsOf(table, rows),
		rows: rows.slice(start, start + pageSize),
		totalCount: rows.length,
		executionTime: 0
	}
}

/**
 * @name lastResultWithFields
 * @description Picks the result to show for a script with several statements: the last one that returned columns, else the last one.
 * @example
 * const shown = lastResultWithFields(results)
 */
export function lastResultWithFields(results: Results[]): Results | undefined {
	for (let index = results.length - 1; index >= 0; index--) {
		if (results[index].fields.length > 0) return results[index]
	}
	return results[results.length - 1]
}

function toParam(value: JsonValue): unknown {
	return value !== null && typeof value === 'object' ? JSON.stringify(value) : value
}

function placeholders(count: number, offset = 0): string {
	return Array.from({ length: count }, function (_, index) {
		return `$${index + 1 + offset}`
	}).join(', ')
}

function mutation(
	affected: number,
	requested: number,
	verb: string
): AdapterResult<MutationResult> {
	return ok({
		success: affected === requested,
		affected_rows: affected,
		message: `${affected} of ${requested} row(s) ${verb}`
	})
}

function deletion(affected: number): AdapterResult<MutationResult> {
	return ok({ success: true, affected_rows: affected, message: `${affected} row(s) deleted` })
}

function canServeSampleData(databaseId: string): boolean {
	if (isNeonConnectionId(databaseId) || isDemoDatabaseReady(databaseId)) return false
	return demoChangeOf(databaseId) !== 'changed'
}

async function openDatabase(databaseId: string): Promise<PostgresDatabase> {
	if (!isNeonConnectionId(databaseId)) return openDemoDatabase(databaseId)
	const connection = neonConnections.get(databaseId)
	if (!connection) throw new Error('This Neon connection is closed. Add it again.')
	return connection.db
}

function tableIn(schema: DatabaseSchema, tableName: string): TableInfo | undefined {
	const { schemaName, tableName: name } = getTableRefParts(tableName)
	return schema.tables.find(
		(table) => table.name === name && table.schema === (schemaName ?? 'public')
	)
}

async function withDatabase<T>(
	databaseId: string,
	run: (db: PostgresDatabase) => Promise<AdapterResult<T>>
): Promise<AdapterResult<T>> {
	try {
		return await run(await openDatabase(databaseId))
	} catch (error) {
		schemaChanged(databaseId)
		return err(errorMessage(error))
	}
}

function writeToDatabase<T>(
	databaseId: string,
	run: (db: PostgresDatabase) => Promise<AdapterResult<T>>
): Promise<AdapterResult<T>> {
	return withDatabase(databaseId, (db) => {
		if (!isNeonConnectionId(databaseId)) markDemoChanged(databaseId)
		return run(db)
	})
}

async function runScript(databaseId: string, db: PostgresDatabase, sql: string) {
	const before = await nextTransactionId(db)
	try {
		return await db.exec(sql)
	} finally {
		const after = await nextTransactionId(db).catch(() => null)
		if (after !== before) markDemoChanged(databaseId)
	}
}

function orderBy(table: TableInfo | undefined, sort?: SortDescriptor): string {
	const keys = (table?.primary_key_columns ?? []).filter((key) => key !== sort?.column)
	const terms = keys.map(quoteIdent)
	if (sort) {
		terms.unshift(`${quoteIdent(sort.column)} ${sort.direction === 'desc' ? 'DESC' : 'ASC'}`)
	}
	return terms.length > 0 ? ` ORDER BY ${terms.join(', ')}` : ''
}

async function fetchFromDatabase(
	db: PostgresDatabase,
	databaseId: string,
	tableName: string,
	page: number,
	pageSize: number,
	sort?: SortDescriptor,
	filters?: FilterDescriptor[],
	conjunction?: FilterConjunction,
	filterGroup?: FilterGroup
): Promise<AdapterResult<TableData>> {
	const startedAt = performance.now()
	const where = buildWhereClauseFrom(filterGroup, filters, conjunction ?? 'AND', 'postgres')
	const whereSql = where ? ` WHERE ${where}` : ''
	const table = tableIn(await liveSchema(databaseId, db), tableName)
	const [rows, count] = await Promise.all([
		db.query<Row>(
			`SELECT * FROM ${tableRef(tableName)}${whereSql}${orderBy(table, sort)} LIMIT ${pageSize} OFFSET ${page * pageSize}`
		),
		db.query<{ count: number }>(
			`SELECT count(*) AS count FROM ${tableRef(tableName)}${whereSql}`
		)
	])
	return ok({
		columns: columnsOf(table ?? findTable(databaseId, tableName), rows.rows),
		rows: rows.rows,
		totalCount: count.rows[0]?.count ?? 0,
		executionTime: Math.round(performance.now() - startedAt)
	})
}

/**
 * @name toQueryResult
 * @description Turns a raw Postgres result into the paged result the SQL console renders.
 * @example
 * const result = toQueryResult(shown, startedAt)
 */
export function toQueryResult(result: Results | undefined, startedAt: number): QueryResult {
	const fields = result?.fields ?? []
	const rows = (result?.rows ?? []) as Row[]
	const columns = fields.map(function (field) {
		return field.name
	})
	const columnDefinitions: ColumnDefinition[] = fields.map(function (field) {
		return {
			name: field.name,
			type: TYPE_NAMES[field.dataTypeID] ?? 'unknown',
			nullable: true,
			primaryKey: false
		}
	})
	const pageCount = Math.ceil(rows.length / QUERY_PAGE_SIZE)
	const rowSource = new BufferedQueryRowSource(
		columnDefinitions,
		pageCount,
		async function (pageIndex) {
			return rows.slice(
				pageIndex * QUERY_PAGE_SIZE,
				(pageIndex + 1) * QUERY_PAGE_SIZE
			) as JsonValue
		}
	)
	if (pageCount > 0) rowSource.push(0, rows.slice(0, QUERY_PAGE_SIZE) as JsonValue)
	return {
		rows: rows.slice(0, QUERY_PAGE_SIZE),
		rowSource,
		columns,
		columnDefinitions,
		rowCount: fields.length > 0 ? rows.length : (result?.affectedRows ?? 0),
		executionTime: Math.round(performance.now() - startedAt)
	}
}

let warmupArmed = false

function warmOnFirstInteraction() {
	if (typeof window === 'undefined' || warmupArmed) return
	warmupArmed = true
	function warm() {
		window.removeEventListener('pointerdown', warm, true)
		window.removeEventListener('keydown', warm, true)
		void openDemoDatabase('demo-ecommerce-001')
	}
	window.addEventListener('pointerdown', warm, true)
	window.addEventListener('keydown', warm, true)
}

/**
 * @name createPgliteAdapter
 * @description The browser demo adapter: the Postgres demo connections run real SQL on PGlite, and everything else (connections, snippets, the SQLite blog demo) stays on the in-memory mock adapter. PGlite starts on the first interaction or the first query that needs it, never during page load; until then table pages come from the seed snapshot.
 * @example
 * const adapter = createPgliteAdapter()
 */
export function createPgliteAdapter(): DataAdapter {
	const base = buildMockAdapter()
	warmOnFirstInteraction()
	for (const id of PG_DEMO_CONNECTION_IDS) {
		if (demoChangeOf(id) === 'reset') void openDemoDatabase(id)
	}

	return withCallCounter({
		...base,

		async fetchTableData(
			connectionId,
			tableName,
			page,
			pageSize,
			sort,
			filters,
			conjunction,
			filterGroup
		) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) {
				return base.fetchTableData(
					connectionId,
					tableName,
					page,
					pageSize,
					sort,
					filters,
					conjunction,
					filterGroup
				)
			}
			const filtered = Boolean(filterGroup?.conditions.length || filters?.length)
			if (canServeSampleData(databaseId) && !filtered) {
				return ok(snapshotPage(databaseId, tableName, page, pageSize, sort))
			}
			return withDatabase(databaseId, function (db) {
				return fetchFromDatabase(
					db,
					databaseId,
					tableName,
					page,
					pageSize,
					sort,
					filters,
					conjunction,
					filterGroup
				)
			})
		},

		async resolvePostgresRelation(connectionId, tableOid, identifier, key) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId)
				return base.resolvePostgresRelation(connectionId, tableOid, identifier, key)
			return withDatabase(databaseId, async (db) => {
				const result = await db.query<PostgresRelation>(
					`SELECT n.nspname AS schema, c.relname AS name, c.relkind::text AS kind,
					 EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent = c.oid) AS has_children,
					 c.oid::int AS table_oid, a.attnum::int AS key_number
					 FROM pg_catalog.pg_class c
					 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
					 JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
					 WHERE c.oid = pg_catalog.to_regclass($1) AND a.attname = $2`,
					[identifier, key]
				)
				const relation = result.rows[0]
				return relation ? ok(relation) : err('Table not found')
			})
		},

		async writeResultRow(connectionId, write) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.writeResultRow(connectionId, write)
			const { edit } = write
			const table = (write.schema ? [write.schema, write.table] : [write.table])
				.map(quoteIdent)
				.join('.')
			const key = quoteIdent(write.key_column)
			const params: unknown[] = []
			function bind(value: JsonValue) {
				params.push(toParam(value))
				return `$${params.length}`
			}
			const action = edit
				? `UPDATE ${table} SET ${quoteIdent(edit.column)} = ${bind(edit.value)}`
				: `DELETE FROM ${table}`
			const conditions = [
				`${key} = ${bind(write.key.value)}`,
				`(SELECT count(*) FROM ${table} WHERE ${key} = ${bind(write.key.value)}) = 1`
			]
			if (edit?.previous) {
				const { value } = edit.previous
				conditions.push(
					`${quoteIdent(edit.column)} ${value === null ? 'IS NULL' : `= ${bind(value)}`}`
				)
			}
			return writeToDatabase(databaseId, async (db) => {
				const result = await db.query(`${action} WHERE ${conditions.join(' AND ')}`, params)
				const affected = result.affectedRows ?? 0
				if (!edit) schemaChanged(databaseId)
				return ok({ success: affected === 1, affected_rows: affected, message: null })
			})
		},

		async getSchema(connectionId) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId || canServeSampleData(databaseId)) return base.getSchema(connectionId)
			return withDatabase(databaseId, async function (db) {
				return ok(await liveSchema(databaseId, db))
			})
		},

		async executeQuery(
			connectionId: string,
			query: string,
			options?: ExecuteQueryOptions
		): Promise<AdapterResult<QueryResult>> {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.executeQuery(connectionId, query, options)
			const queryId = allocateQueryId()
			pendingQueries.set(queryId, connectionId)
			options?.onStarted?.([queryId])
			try {
				return await withDatabase(databaseId, async function (db) {
					if (cancelledQueries.has(queryId)) return err('Query cancelled')
					pendingQueries.delete(queryId)
					const startedAt = performance.now()
					const results = await runScript(databaseId, db, query)
					schemaChanged(databaseId)
					const result = toQueryResult(lastResultWithFields(results), startedAt)
					options?.onRows?.(result)
					return ok(result)
				})
			} finally {
				pendingQueries.delete(queryId)
				cancelledQueries.delete(queryId)
			}
		},

		async cancelQueries(queryIds) {
			for (const queryId of queryIds) {
				if (pendingQueries.has(queryId)) cancelledQueries.add(queryId)
			}
			await base.cancelQueries(queryIds)
		},

		async cancelActiveQuery(connectionId) {
			for (const [queryId, owner] of pendingQueries) {
				if (owner === connectionId) cancelledQueries.add(queryId)
			}
			await base.cancelActiveQuery(connectionId)
		},

		async updateCell(
			connectionId,
			tableName,
			primaryKeyColumn,
			primaryKeyValue,
			columnName,
			newValue
		) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) {
				return base.updateCell(
					connectionId,
					tableName,
					primaryKeyColumn,
					primaryKeyValue,
					columnName,
					newValue
				)
			}
			return writeToDatabase(databaseId, async function (db) {
				const result = await db.query(
					`UPDATE ${tableRef(tableName)} SET ${quoteIdent(columnName)} = $1 WHERE ${quoteIdent(primaryKeyColumn)} = $2`,
					[toParam(newValue), toParam(primaryKeyValue)]
				)
				return mutation(result.affectedRows ?? 0, 1, 'updated')
			})
		},

		async updateCells(
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			cells: CellWrite[]
		) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId)
				return base.updateCells(connectionId, tableName, primaryKeyColumn, cells)
			const keysLast = [
				...cells.filter((cell) => cell.columnName !== primaryKeyColumn),
				...cells.filter((cell) => cell.columnName === primaryKeyColumn)
			]
			return writeToDatabase(databaseId, function (db) {
				return db.transaction(async function (tx) {
					for (const cell of keysLast) {
						const result = await tx.query(
							`UPDATE ${tableRef(tableName)} SET ${quoteIdent(cell.columnName)} = $1 WHERE ${quoteIdent(primaryKeyColumn)} = $2`,
							[toParam(cell.newValue), toParam(cell.primaryKeyValue)]
						)
						if (result.affectedRows !== 1) {
							throw new Error(
								'One of the rows no longer exists, so nothing was saved.'
							)
						}
					}
					return mutation(cells.length, cells.length, 'updated')
				})
			})
		},

		async deleteRows(connectionId, tableName, primaryKeyColumn, primaryKeyValues) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) {
				return base.deleteRows(connectionId, tableName, primaryKeyColumn, primaryKeyValues)
			}
			if (primaryKeyValues.length === 0) return deletion(0)
			return writeToDatabase(databaseId, async function (db) {
				const keys = primaryKeyValues.map(toParam)
				const sql = `DELETE FROM ${tableRef(tableName)} WHERE ${quoteIdent(primaryKeyColumn)} IN (${placeholders(keys.length)})`
				let affected = 0
				if (restoresDeletes(databaseId, tableName)) {
					const schema = await liveSchema(databaseId, db)
					const name = getTableRefParts(tableName).tableName
					const effects = await db.transaction(async function (tx) {
						const found = await readDeleteSideEffects(
							tx,
							schema,
							name,
							primaryKeyColumn,
							keys
						)
						affected = (await tx.query(sql, keys)).affectedRows ?? 0
						return found
					})
					deleteSideEffects.set(deletionKey(databaseId, name, keys), effects)
				} else {
					affected = (await db.query(sql, keys)).affectedRows ?? 0
				}
				schemaChanged(databaseId)
				return deletion(affected)
			})
		},

		async insertRows(connectionId, tableName, rows) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.insertRows(connectionId, tableName, rows)
			return writeToDatabase(databaseId, async function (db) {
				let key = ''
				if (restoresDeletes(databaseId, tableName)) {
					const schema = await liveSchema(databaseId, db)
					const name = getTableRefParts(tableName).tableName
					const primaryKey = schema.tables.find(function (table) {
						return table.name === name
					})?.primary_key_columns?.[0]
					key = deletionKey(
						databaseId,
						name,
						rows.map((row) => row[primaryKey ?? ''])
					)
				}
				const effects = deleteSideEffects.get(key)
				let isCommitting = false
				try {
					const inserted = await db.transaction(async function (tx) {
						let affected = 0
						for (const row of rows) {
							const columns = Object.keys(row)
							const result = await tx.query(
								columns.length === 0
									? `INSERT INTO ${tableRef(tableName)} DEFAULT VALUES`
									: `INSERT INTO ${tableRef(tableName)} (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders(columns.length)})`,
								columns.map(function (column) {
									return toParam(row[column])
								})
							)
							affected += result.affectedRows ?? 0
						}
						if (effects) await restoreDeleteSideEffects(tx, effects)
						schemaChanged(databaseId)
						isCommitting = true
						return mutation(affected, rows.length, 'inserted')
					})
					deleteSideEffects.delete(key)
					return inserted
				} catch (error) {
					return { ok: false, error: errorMessage(error), savedNothing: !isCommitting }
				}
			})
		},

		async insertRow(connectionId, tableName, rowData) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.insertRow(connectionId, tableName, rowData)
			const columns = Object.keys(rowData)
			return writeToDatabase(databaseId, async function (db) {
				const result = await db.query(
					columns.length === 0
						? `INSERT INTO ${tableRef(tableName)} DEFAULT VALUES`
						: `INSERT INTO ${tableRef(tableName)} (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders(columns.length)})`,
					columns.map(function (column) {
						return toParam(rowData[column])
					})
				)
				schemaChanged(databaseId)
				return mutation(result.affectedRows ?? 0, 1, 'inserted')
			})
		},

		async duplicateRows(connectionId, tableName, primaryKeyColumn, primaryKeyValues) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) {
				return base.duplicateRows(
					connectionId,
					tableName,
					primaryKeyColumn,
					primaryKeyValues
				)
			}
			if (primaryKeyValues.length === 0) return mutation(0, 0, 'inserted')
			return writeToDatabase(databaseId, async function (db) {
				const table = tableIn(await liveSchema(databaseId, db), tableName)
				if (!table) return mutation(0, primaryKeyValues.length, 'inserted')
				const columns = table.columns
					.filter(function (column) {
						return column.name !== primaryKeyColumn
					})
					.map(function (column) {
						return quoteIdent(column.name)
					})
					.join(', ')
				const result = await db.query(
					`INSERT INTO ${tableRef(tableName)} (${columns}) SELECT ${columns} FROM ${tableRef(tableName)} WHERE ${quoteIdent(primaryKeyColumn)} IN (${placeholders(primaryKeyValues.length)})`,
					primaryKeyValues.map(toParam)
				)
				schemaChanged(databaseId)
				return mutation(result.affectedRows ?? 0, primaryKeyValues.length, 'inserted')
			})
		},

		async executeBatch(connectionId, statements) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.executeBatch(connectionId, statements)
			return writeToDatabase(databaseId, async function (db) {
				await db.transaction(async function (tx) {
					for (const statement of statements) await tx.exec(statement)
				})
				schemaChanged(databaseId)
				return ok(undefined)
			})
		},

		async dropTable(connectionId, tableName) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.dropTable(connectionId, tableName)
			return writeToDatabase(databaseId, async function (db) {
				const cascade = isNeonConnectionId(databaseId) ? '' : ' CASCADE'
				await db.exec(`DROP TABLE ${tableRef(tableName)}${cascade}`)
				schemaChanged(databaseId)
				return ok(undefined)
			})
		},

		async dropColumn(connectionId, tableName, columnName) {
			const databaseId = resolveDatabaseId(connectionId)
			if (!databaseId) return base.dropColumn(connectionId, tableName, columnName)
			return writeToDatabase(databaseId, async function (db) {
				await db.exec(
					`ALTER TABLE ${tableRef(tableName)} DROP COLUMN ${quoteIdent(columnName)}`
				)
				schemaChanged(databaseId)
				return ok(undefined)
			})
		}
	})
}
