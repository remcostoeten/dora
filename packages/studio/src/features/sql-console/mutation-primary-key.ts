import type { DataAdapter } from '@studio/core/data-provider/types'
import type { DatabaseType } from '@studio/features/connections/types'
import type { ColumnDefinition } from '@studio/features/database-studio/types'
import type {
	ExactValue,
	JsonValue,
	PostgresRelation,
	PostgresTarget,
	ResultWrite
} from '@studio/lib/bindings'
import { getTableRefId } from '@studio/shared/utils/table-ref'
import { postgresKeyKind, toExactValue, valueKind, type ValueKind } from './lib/exact-value'
import { analyzeEditableSelect } from './query-target'
import type { TableInfo } from './types'

export type ResultColumn = {
	/** Exact database column name. */
	name: string
	kind: ValueKind | null
	/** Result rows whose shown value is not the stored one, or null when there are too many. */
	lossyRows: readonly number[] | null
}

export type ResultTarget = {
	kind: 'ok'
	/** Result-column spelling used to read the PK from row objects. */
	name: string
	/** Id of the table in the snapshot cache of the table view. */
	tableName: string
	schema: string | null
	table: string
	databaseType?: DatabaseType
	key: ResultColumn
	/** Map of editable result-column names to their database columns. */
	editableColumns: Record<string, ResultColumn>
	/** How to find the source table in the Postgres catalog. */
	postgres?: { tableOid: number | null; columnId: number | null; identifier: string }
}

export type MutationPrimaryKeyResolution = ResultTarget | { kind: 'disabled'; reason: string }

type ResolveArgs = {
	sourceTable?: string
	executedQuery?: string
	databaseType?: DatabaseType
	currentDatabase?: string
	resultColumns: string[]
	columnDefinitions?: ColumnDefinition[]
	schemaTables: TableInfo[]
}

const NOT_PLAIN_SELECT_REASON =
	'Only plain SELECT queries from a single table can be edited directly.'
const VIEW_NOT_MUTABLE_REASON = 'Views cannot be edited directly from SQL results.'
const COMPOSITE_KEY_REASON =
	'Composite primary keys are not yet supported for SQL result mutations.'
const NO_PRIMARY_KEY_REASON =
	'No primary key was found for this result set, so edit/delete is disabled.'

const POSTGRES = new Set<DatabaseType | undefined>(['postgres', 'cockroach'])
const MYSQL = new Set<DatabaseType | undefined>(['mysql', 'mariadb'])
const SQLITE = new Set<DatabaseType | undefined>(['sqlite', 'libsql', 'd1'])

function disabled(reason: string): MutationPrimaryKeyResolution {
	return { kind: 'disabled', reason }
}

function foldAscii(name: string) {
	return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

function quoteAnsi(name: string) {
	return '"' + name.replace(/"/g, '""') + '"'
}

/**
 * @name resolveMutationPrimaryKey
 * @description Maps direct result columns to one declared table key and writable columns.
 * @example
 * const target = resolveMutationPrimaryKey(args)
 */
export function resolveMutationPrimaryKey(args: ResolveArgs): MutationPrimaryKeyResolution {
	const { executedQuery, databaseType, resultColumns, schemaTables, currentDatabase } = args
	const target = executedQuery && analyzeEditableSelect(executedQuery, databaseType)
	if (!target) return disabled(NOT_PLAIN_SELECT_REASON)
	const isPostgres = POSTGRES.has(databaseType)
	const isMySql = MYSQL.has(databaseType)
	const isSqlite = SQLITE.has(databaseType)
	const { schema, table: tableName } = target
	if (isSqlite && schema && foldAscii(schema) !== 'main')
		return disabled('Only tables in main can be edited.')

	function canonicalColumn(name: string) {
		if (isPostgres) return name
		return isSqlite ? foldAscii(name) : name.toLowerCase()
	}
	function canonicalTable(name: string) {
		// MySQL can hold two tables whose names differ only in case.
		return isMySql ? name : canonicalColumn(name)
	}
	function isSourceSchema(loaded: string | undefined) {
		if (isSqlite) return true
		if (schema) return !!loaded && canonicalTable(loaded) === canonicalTable(schema)
		// MySQL loads only the database of the connection, whose name the server may fold.
		if (isMySql && loaded && currentDatabase)
			return loaded.toLowerCase() === currentDatabase.toLowerCase()
		return true
	}

	const named = schemaTables.filter(
		(table) =>
			canonicalTable(table.name) === canonicalTable(tableName) && isSourceSchema(table.schema)
	)
	// The live catalog check refuses the write when the search path picks another schema.
	const inPublic = named.filter((table) => table.schema === 'public')
	const matches = isPostgres && !schema && inPublic.length === 1 ? inPublic : named
	if (matches.length !== 1)
		return disabled(
			matches.length
				? 'Qualify the table name to identify a single schema.'
				: 'The table could not be matched to the loaded schema.'
		)
	const table = matches[0]
	if (table.type !== 'table') return disabled(VIEW_NOT_MUTABLE_REASON)
	if (isPostgres && !table.schema)
		return disabled('The table schema cannot be identified safely.')

	const columns = table.columns ?? []
	const keys = columns.filter((column) => column.primaryKey)
	if (keys.length !== 1)
		return disabled(keys.length ? COMPOSITE_KEY_REASON : NO_PRIMARY_KEY_REASON)
	const key = keys[0].name
	const byName = new Map(columns.map((column) => [canonicalColumn(column.name), column]))
	if (
		byName.size !== columns.length ||
		new Set(resultColumns.map(canonicalColumn)).size !== resultColumns.length
	)
		return disabled('Column names are ambiguous in this result.')
	const resultKey = resultColumns.find((name) => canonicalColumn(name) === canonicalColumn(key))
	if (!resultKey)
		return disabled(`Include the primary key column "${key}" in the SELECT to enable edits.`)

	const { projections } = target
	const stars = projections.filter((projection) => projection.kind === 'star').length
	function isDirect(name: string) {
		const explicit = projections.filter(
			(projection) =>
				projection.kind !== 'star' &&
				projection.outputName !== undefined &&
				canonicalColumn(projection.outputName) === canonicalColumn(name)
		)
		if (stars) return stars === 1 && !explicit.length
		const projection = explicit[0]
		return (
			explicit.length === 1 &&
			projection.kind === 'column' &&
			canonicalColumn(projection.sourceName) === canonicalColumn(name)
		)
	}
	if (!isDirect(key))
		return disabled(
			`Select the primary key "${key}" directly under its own name to enable edits.`
		)

	const origins = new Map(args.columnDefinitions?.map(({ name, origin }) => [name, origin]))
	const origin = origins.get(resultKey)
	if (origin?.mayBeTemporary && !schema)
		return disabled(
			`A temporary table may hide this one. Select from main.${table.name} to edit the result.`
		)
	if (
		databaseType === 'sqlite' &&
		(origin?.sqlite?.database !== 'main' ||
			canonicalTable(origin.sqlite.table) !== canonicalTable(table.name) ||
			canonicalColumn(origin.sqlite.column) !== canonicalColumn(key))
	)
		return disabled('The key did not come from the selected main table.')

	function resultColumn(name: string, column: { name: string; type: string }): ResultColumn {
		const lossyRows = origins.get(name)?.lossyRows
		return {
			name: column.name,
			kind: valueKind(column.type, databaseType),
			lossyRows: lossyRows === undefined ? [] : lossyRows
		}
	}

	const keyColumn = resultColumn(resultKey, keys[0])
	if (origin?.postgres) keyColumn.kind = postgresKeyKind(origin.postgres.typeOid)
	if (!keyColumn.kind || keyColumn.kind === 'boolean')
		return disabled('The primary key cannot be represented safely.')

	const editableColumns: Record<string, ResultColumn> = Object.create(null)
	for (const name of resultColumns) {
		const column = byName.get(canonicalColumn(name))
		if (column && column.name !== key && isDirect(name))
			editableColumns[name] = resultColumn(name, column)
	}
	return {
		kind: 'ok',
		name: resultKey,
		tableName: getTableRefId(table),
		schema: table.schema || null,
		table: table.name,
		databaseType,
		key: keyColumn,
		editableColumns,
		...(isPostgres
			? {
					postgres: {
						tableOid: origin?.postgres?.tableOid ?? null,
						columnId: origin?.postgres?.columnId ?? null,
						identifier: (schema ? [schema, tableName] : [tableName])
							.map(quoteAnsi)
							.join('.')
					}
				}
			: {})
	}
}

function isLossy(column: ResultColumn, index: number) {
	return column.lossyRows === null || column.lossyRows.includes(index)
}

/**
 * @name resultRowKey
 * @description Returns the key that finds a result row in the database again, or null when the shown key is not the stored one, which makes that row read-only.
 * @example
 * const key = resultRowKey(target, row, index)
 */
export function resultRowKey(
	target: ResultTarget,
	row: Record<string, unknown>,
	index: number
): ExactValue | null {
	if (isLossy(target.key, index)) return null
	return toExactValue(target.key.kind, row[target.name], target.databaseType)
}

/**
 * @name previousCellValue
 * @description Returns the value an edit requires the database to still hold, or null to leave the comparison out because the shown value does not round-trip.
 * @example
 * const previous = previousCellValue(target, column, index, 'Alice')
 */
export function previousCellValue(
	target: ResultTarget,
	column: ResultColumn,
	index: number,
	value: unknown
): ExactValue | null {
	if (value === null) return { value: null, integer: false }
	if (isLossy(column, index)) return null
	return toExactValue(column.kind, value, target.databaseType)
}

/**
 * @name buildResultWrite
 * @description Builds the guarded write for one result row: an edit of one cell, or a delete when there is no edit.
 * @example
 * const write = buildResultWrite(target, null, key)
 */
export function buildResultWrite(
	target: ResultTarget,
	postgres: PostgresTarget | null,
	key: ExactValue,
	edit?: { column: string; value: JsonValue; previous: ExactValue | null }
): ResultWrite {
	return {
		schema: target.schema,
		table: target.table,
		postgres,
		key_column: target.key.name,
		key,
		edit: edit ?? null
	}
}

export type RelationCheck =
	| { ok: true; postgres: PostgresTarget | null }
	| { ok: false; reason: string }

function relationProblem(target: ResultTarget, relation: PostgresRelation): string | null {
	const { kind } = relation
	if (kind !== 'r' && kind !== 'p')
		return 'Only ordinary and partitioned tables can be edited directly.'
	if (kind === 'r' && relation.has_children)
		return 'Tables with inheritance children are read-only because keys can repeat across tables.'
	const columnId = target.postgres?.columnId ?? null
	if (
		relation.schema !== target.schema ||
		relation.name !== target.table ||
		(columnId !== null && relation.key_number !== columnId)
	)
		return 'The query resolved to a different table than the loaded schema.'
	return null
}

/**
 * @name checkResultRelation
 * @description Finds the source table of a Postgres result in the live catalog before the first write. Other engines need no lookup.
 * @example
 * const check = await checkResultRelation(adapter, connectionId, target)
 */
export async function checkResultRelation(
	adapter: Pick<DataAdapter, 'resolvePostgresRelation'>,
	connectionId: string,
	target: ResultTarget
): Promise<RelationCheck> {
	if (!target.postgres) return { ok: true, postgres: null }
	const { tableOid, identifier } = target.postgres
	try {
		const result = await adapter.resolvePostgresRelation(
			connectionId,
			tableOid,
			identifier,
			target.key.name
		)
		if (!result.ok)
			return { ok: false, reason: 'Cannot verify the source table. ' + result.error }
		const relation = result.data
		const reason = relationProblem(target, relation)
		if (reason) return { ok: false, reason }
		return {
			ok: true,
			postgres: {
				table_oid: relation.table_oid,
				key_number: relation.key_number,
				partitioned: relation.kind === 'p'
			}
		}
	} catch (error) {
		const detail = error instanceof Error ? ' ' + error.message : ''
		return { ok: false, reason: 'Cannot verify the source table.' + detail }
	}
}
