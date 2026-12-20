import type { DatabaseSchema } from '@studio/lib/bindings'
import { pickDefaultQueryTable } from '@studio/shared/utils/default-query-table'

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
 * it exists, otherwise the engine's main schema, otherwise the schema of the
 * first user table. Returns null when there is nothing to choose between.
 *
 * @example
 * resolveVisibleSchema(schema, undefined) // "public"
 */
export function resolveVisibleSchema(
	schema: DatabaseSchema,
	chosen: string | undefined
): string | null {
	const names = listSchemaNames(schema)
	if (names.length < 2) return null
	if (chosen && names.includes(chosen)) return chosen
	const main = MAIN_SCHEMAS.find((name) => schema.tables.some((table) => table.schema === name))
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
