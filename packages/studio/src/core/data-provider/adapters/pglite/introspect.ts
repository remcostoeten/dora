import type { DatabaseSchema, ForeignKeyInfo, IndexInfo, TableInfo } from '@studio/lib/bindings'
import type { PostgresQueryable } from '../postgres-database'
import { quoteIdent } from './seed'

type ColumnRow = {
	schema_name: string
	table_name: string
	name: string
	data_type: string
	is_nullable: boolean
	default_value: string | null
}

type IndexRow = {
	schema_name: string
	table_name: string
	name: string
	is_unique: boolean
	is_primary: boolean
	column_names: string[]
}

type ForeignKeyRow = {
	schema_name: string
	table_name: string
	column_name: string
	referenced_schema: string
	referenced_table: string
	referenced_column: string
}

const USER_SCHEMAS = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_(toast|temp)'`

const COLUMNS_SQL = `
SELECT n.nspname AS schema_name, c.relname AS table_name, a.attname AS name,
	format_type(a.atttypid, a.atttypmod) AS data_type,
	NOT a.attnotnull AS is_nullable,
	pg_get_expr(d.adbin, d.adrelid) AS default_value
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE ${USER_SCHEMAS} AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY n.nspname, c.relname, a.attnum`

const INDEXES_SQL = `
SELECT n.nspname AS schema_name, t.relname AS table_name, i.relname AS name,
	ix.indisunique AS is_unique, ix.indisprimary AS is_primary,
	to_json(ARRAY(
		SELECT a.attname
		FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, position)
		JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
		ORDER BY k.position
	)) AS column_names
FROM pg_index ix
JOIN pg_class t ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE ${USER_SCHEMAS}
ORDER BY n.nspname, t.relname, i.relname`

const FOREIGN_KEYS_SQL = `
SELECT n.nspname AS schema_name, t.relname AS table_name, a.attname AS column_name,
	rn.nspname AS referenced_schema, r.relname AS referenced_table, ra.attname AS referenced_column
FROM pg_constraint co
JOIN pg_class t ON t.oid = co.conrelid
JOIN pg_class r ON r.oid = co.confrelid
JOIN pg_namespace rn ON rn.oid = r.relnamespace
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = co.conkey[1]
JOIN pg_attribute ra ON ra.attrelid = co.confrelid AND ra.attnum = co.confkey[1]
WHERE co.contype = 'f' AND ${USER_SCHEMAS}`

type CountRow = { schema_name: string; table_name: string; total: number | null }

export type RowCounts = 'exact' | 'estimate'

const ESTIMATES_SQL = `
SELECT n.nspname AS schema_name, c.relname AS table_name,
	CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples::bigint END AS total
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE ${USER_SCHEMAS} AND c.relkind IN ('r', 'p')`

function tableKey(schema: string, table: string): string {
	return JSON.stringify([schema, table])
}

function quoteLiteral(value: string): string {
	return `'${value.replace(/'/g, "''")}'`
}

async function countRows(
	db: PostgresQueryable,
	tables: TableInfo[],
	mode: RowCounts
): Promise<Map<string, number | null>> {
	if (tables.length === 0) return new Map()
	const exactSql = tables
		.map(
			({ schema, name }) =>
				`SELECT ${quoteLiteral(schema)} AS schema_name, ${quoteLiteral(name)} AS table_name, count(*) AS total FROM ${quoteIdent(schema)}.${quoteIdent(name)}`
		)
		.join(' UNION ALL ')
	const result = await db.query<CountRow>(mode === 'exact' ? exactSql : ESTIMATES_SQL)
	return new Map(result.rows.map((row) => [tableKey(row.schema_name, row.table_name), row.total]))
}

/**
 * @name readLiveSchema
 * @description Reads tables, columns, keys, indexes and row counts from a Postgres database, so tables and columns created or dropped in the SQL console show up in the sidebar and grid. Estimated counts come from the planner statistics, so large tables are not scanned.
 * @example
 * const schema = await readLiveSchema(db)
 */
export async function readLiveSchema(
	db: PostgresQueryable,
	rowCounts: RowCounts = 'exact'
): Promise<DatabaseSchema> {
	const [columns, indexes, foreignKeys] = await Promise.all([
		db.query<ColumnRow>(COLUMNS_SQL),
		db.query<IndexRow>(INDEXES_SQL),
		db.query<ForeignKeyRow>(FOREIGN_KEYS_SQL)
	])

	const references = new Map<string, ForeignKeyInfo>()
	for (const row of foreignKeys.rows) {
		references.set(`${tableKey(row.schema_name, row.table_name)}.${row.column_name}`, {
			referenced_table: row.referenced_table,
			referenced_column: row.referenced_column,
			referenced_schema: row.referenced_schema
		})
	}

	const indexesByTable = new Map<string, IndexInfo[]>()
	for (const row of indexes.rows) {
		const key = tableKey(row.schema_name, row.table_name)
		const list = indexesByTable.get(key) ?? []
		list.push({
			name: row.name,
			column_names: row.column_names,
			is_unique: row.is_unique,
			is_primary: row.is_primary
		})
		indexesByTable.set(key, list)
	}

	const tables = new Map<string, TableInfo>()
	for (const row of columns.rows) {
		const key = tableKey(row.schema_name, row.table_name)
		const primaryKey =
			indexesByTable.get(key)?.find(function (index) {
				return index.is_primary
			})?.column_names ?? []
		const table = tables.get(key) ?? {
			name: row.table_name,
			schema: row.schema_name,
			columns: [],
			primary_key_columns: primaryKey,
			indexes: indexesByTable.get(key) ?? []
		}
		table.columns.push({
			name: row.name,
			data_type: row.data_type,
			is_nullable: row.is_nullable,
			default_value: row.default_value,
			is_primary_key: primaryKey.includes(row.name),
			is_auto_increment: row.default_value?.startsWith('nextval(') ?? false,
			foreign_key: references.get(`${key}.${row.name}`) ?? null
		})
		tables.set(key, table)
	}

	const found = [...tables.values()]
	const counts = await countRows(db, found, rowCounts)
	for (const table of found) {
		table.row_count_estimate = counts.get(tableKey(table.schema, table.name)) ?? null
	}

	const schemas = [...new Set(['public', ...found.map((table) => table.schema)])]
	return { tables: found, schemas, unique_columns: ['id'] }
}
