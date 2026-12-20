import type { DatabaseSchema } from '@studio/lib/bindings'
import {
	isInternalQueryTable,
	pickDefaultQueryTable
} from '@studio/shared/utils/default-query-table'
import { getTableRefId } from '@studio/shared/utils/table-ref'
import type { TableItem } from './types'

const MAIN_SCHEMAS = ['public', 'dbo', 'main']

/**
 * @name listSchemaNames
 * @description Lists the schemas a table list can be narrowed to. Engines that
 * report no schemas, such as SQLite, give an empty list.
 *
 * @example
 * listSchemaNames(schema) // ["public", "sales"]
 */
export function listSchemaNames(schema: DatabaseSchema): string[] {
	if (schema.schemas.length === 0) return []
	const used = schema.tables.map((table) => table.schema).filter(Boolean)
	return [...new Set([...schema.schemas, ...used])].sort()
}

/**
 * @name resolveVisibleSchema
 * @description Picks the schema whose tables are listed: the chosen one while
 * it exists, otherwise the engine's main schema when it holds a user table,
 * otherwise the schema of the first user table. Returns null for every schema:
 * when that was chosen, or when there is nothing to choose between.
 *
 * @example
 * resolveVisibleSchema(schema, undefined) // "public"
 */
export function resolveVisibleSchema(
	schema: DatabaseSchema,
	chosen: string | null | undefined
): string | null {
	const names = listSchemaNames(schema)
	if (names.length < 2 || chosen === null) return null
	if (chosen && names.includes(chosen)) return chosen
	const main = MAIN_SCHEMAS.find((name) =>
		schema.tables.some((table) => table.schema === name && !isInternalQueryTable(table.name))
	)
	return main ?? (pickDefaultQueryTable(schema.tables)?.schema || names[0])
}

/**
 * @name tablesInSchema
 * @description Keeps the tables of one schema. Tables without a schema always
 * stay, and a null schema keeps everything.
 *
 * @example
 * tablesInSchema(schema, 'sales')
 */
export function tablesInSchema(
	schema: DatabaseSchema,
	visibleSchema: string | null
): DatabaseSchema['tables'] {
	if (visibleSchema === null) return schema.tables
	return schema.tables.filter((table) => !table.schema || table.schema === visibleSchema)
}

/**
 * @name listSidebarTables
 * @description Lists the tables the sidebar shows. A search covers every
 * schema, and a table outside the visible schema carries its schema name.
 *
 * @example
 * listSidebarTables(schema, 'public', 'orders')
 */
export function listSidebarTables(
	schema: DatabaseSchema,
	visibleSchema: string | null,
	search: string
): TableItem[] {
	const query = search.trim().toLowerCase()
	const hasSchemaChoice = listSchemaNames(schema).length > 1
	return tablesInSchema(schema, query ? null : visibleSchema)
		.filter((table) => table.name.toLowerCase().includes(query))
		.map((table) => ({
			id: getTableRefId(table),
			name: table.name,
			rowCount: table.row_count_estimate ?? 0,
			type: 'table',
			schemaName:
				hasSchemaChoice && table.schema && table.schema !== visibleSchema
					? table.schema
					: undefined
		}))
}
