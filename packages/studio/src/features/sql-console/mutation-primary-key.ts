import type { DataAdapter } from '@studio/core/data-provider/types'
import type { DatabaseType } from '@studio/features/connections/types'
import type { ColumnDefinition } from '@studio/features/database-studio/types'
import { getTableRefParts } from '@studio/shared/utils/table-ref'
import { analyzeEditableSelect } from './query-target'
import type { TableInfo } from './types'

export type MutationPrimaryKeyResolution =
	| {
			kind: 'ok'
			/** Result-column spelling used to read the PK from row objects. */
			name: string
			/** Exact database table name targeted by UPDATE/DELETE. */
			tableName: string
			relationIdentifier?: string
			/** Exact database column name for the PK in WHERE clauses. */
			primaryKeyColumn: string
			/** Map of editable result-column names to exact database column names. */
			editableColumns: Record<string, string>
	  }
	| { kind: 'disabled'; reason: string }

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

/**
 * @name resolveMutationPrimaryKey
 * @description Maps direct result columns to one declared table key and writable columns.
 * @example
 * const target = resolveMutationPrimaryKey(args)
 */
export function resolveMutationPrimaryKey(args: ResolveArgs): MutationPrimaryKeyResolution {
	const { executedQuery, databaseType, resultColumns, schemaTables, currentDatabase } = args
	const target = executedQuery && analyzeEditableSelect(executedQuery, databaseType)
	if (!target || target.table.includes('.') || target.schema?.includes('.')) {
		return { kind: 'disabled', reason: NOT_PLAIN_SELECT_REASON }
	}
	const postgres = databaseType === 'postgres' || databaseType === 'cockroach'
	const mysql = databaseType === 'mysql' || databaseType === 'mariadb'
	const sqlite = databaseType === 'sqlite'
	function canonical(name: string) {
		return postgres ? name : name.toLowerCase()
	}
	const defaultSchema = sqlite ? 'main' : mysql ? currentDatabase : undefined
	const schema = target.schema ?? defaultSchema
	const matches = schemaTables.filter((table) => {
		if (canonical(table.name) !== canonical(target.table)) return false
		const loadedSchema = table.schema || defaultSchema
		if (!schema) return !mysql || !loadedSchema
		return loadedSchema !== undefined && canonical(loadedSchema) === canonical(schema)
	})
	if (matches.length !== 1) {
		return {
			kind: 'disabled',
			reason: matches.length
				? 'Qualify the table name to identify a single schema.'
				: 'The table could not be matched to the loaded schema.'
		}
	}
	const table = matches[0]
	if (table.type !== 'table') return { kind: 'disabled', reason: VIEW_NOT_MUTABLE_REASON }
	const writeSchema = table.schema || defaultSchema
	const tableName = writeSchema ? `${writeSchema}.${table.name}` : table.name
	const parts = getTableRefParts(tableName)
	if (
		(postgres && !writeSchema) ||
		parts.tableName !== table.name ||
		parts.schemaName !== (writeSchema || null)
	) {
		return { kind: 'disabled', reason: 'The table schema cannot be identified safely.' }
	}
	const columns = table.columns ?? []
	const keys = columns.filter((column) => column.primaryKey)
	if (keys.length !== 1)
		return {
			kind: 'disabled',
			reason: keys.length ? COMPOSITE_KEY_REASON : NO_PRIMARY_KEY_REASON
		}
	const key = keys[0].name
	const byName = new Map(columns.map(({ name }) => [canonical(name), name]))
	if (
		byName.size !== columns.length ||
		new Set(resultColumns.map(canonical)).size !== resultColumns.length
	) {
		return { kind: 'disabled', reason: 'Column names are ambiguous in this result.' }
	}
	const resultKey = resultColumns.find((column) => canonical(column) === canonical(key))
	if (!resultKey)
		return {
			kind: 'disabled',
			reason: `Include the primary key column "${key}" in the SELECT to enable edits.`
		}
	const { projections } = target
	const stars = projections.filter((projection) => projection.kind === 'star').length
	function direct(name: string) {
		const explicit = projections.filter(
			(projection) =>
				projection.kind !== 'star' &&
				projection.outputName !== undefined &&
				canonical(projection.outputName) === canonical(name)
		)
		if (stars) return stars === 1 && !explicit.length
		const projection = explicit[0]
		return (
			explicit.length === 1 &&
			projection.kind === 'column' &&
			canonical(projection.sourceName) === canonical(name)
		)
	}
	if (!direct(key))
		return {
			kind: 'disabled',
			reason: `Select the primary key "${key}" directly under its own name to enable edits.`
		}
	const editableColumns: Record<string, string> = Object.create(null)
	for (const name of resultColumns) {
		const column = byName.get(canonical(name))
		if (column && column !== key && direct(name)) editableColumns[name] = column
	}
	return {
		kind: 'ok',
		name: resultKey,
		tableName,
		primaryKeyColumn: key,
		editableColumns,
		...(postgres
			? {
					relationIdentifier: [target.schema, target.table]
						.filter((part) => part !== undefined)
						.map((part) => '"' + part.replace(/"/g, '""') + '"')
						.join('.')
				}
			: {})
	}
}

/**
 * @name checkResultRelation
 * @description Verifies the executed FROM name against the live Postgres catalog before writing.
 * @example
 * const reason = await checkResultRelation(adapter, connectionId, target)
 */
export async function checkResultRelation(
	adapter: Pick<DataAdapter, 'resolvePostgresRelation'>,
	connectionId: string,
	target: Extract<MutationPrimaryKeyResolution, { kind: 'ok' }>
): Promise<string | null> {
	if (!target.relationIdentifier) return null
	try {
		const result = await adapter.resolvePostgresRelation(
			connectionId,
			target.relationIdentifier
		)
		if (!result.ok) return 'Cannot verify the source table. ' + result.error
		const [schema, name, kind, hasChildren] = result.data
		if (kind !== 'r' && kind !== 'p')
			return 'Only ordinary and partitioned tables can be edited directly.'
		if (kind === 'r' && hasChildren !== false)
			return 'Tables with inheritance children are read-only because keys can repeat across tables.'
		if (schema.includes('.') || name.includes('.') || schema + '.' + name !== target.tableName)
			return 'The query resolved to a different table than the loaded schema.'
		return null
	} catch (error) {
		return (
			'Cannot verify the source table.' + (error instanceof Error ? ' ' + error.message : '')
		)
	}
}
