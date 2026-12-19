import type { DatabaseSchema, ForeignKeyInfo, IndexInfo, TableInfo } from '@studio/lib/bindings'
import type { DemoDatabase } from './database'
import { quoteIdent } from './seed'

type ColumnRow = {
	table_name: string
	name: string
	data_type: string
	is_nullable: boolean
	default_value: string | null
}

type IndexRow = {
	table_name: string
	name: string
	is_unique: boolean
	is_primary: boolean
	column_names: string[]
}

type ForeignKeyRow = {
	table_name: string
	column_name: string
	referenced_table: string
	referenced_column: string
}

const COLUMNS_SQL = `
SELECT c.relname AS table_name, a.attname AS name,
	format_type(a.atttypid, a.atttypmod) AS data_type,
	NOT a.attnotnull AS is_nullable,
	pg_get_expr(d.adbin, d.adrelid) AS default_value
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY c.relname, a.attnum`

const INDEXES_SQL = `
SELECT t.relname AS table_name, i.relname AS name,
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
WHERE n.nspname = 'public'
ORDER BY t.relname, i.relname`

const FOREIGN_KEYS_SQL = `
SELECT t.relname AS table_name, a.attname AS column_name,
	r.relname AS referenced_table, ra.attname AS referenced_column
FROM pg_constraint co
JOIN pg_class t ON t.oid = co.conrelid
JOIN pg_class r ON r.oid = co.confrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = co.conkey[1]
JOIN pg_attribute ra ON ra.attrelid = co.confrelid AND ra.attnum = co.confkey[1]
WHERE co.contype = 'f' AND n.nspname = 'public'`

async function countRows(db: DemoDatabase, tables: string[]): Promise<Map<string, number>> {
	if (tables.length === 0) return new Map()
	const sql = tables
		.map(function (table) {
			const name = `'${table.replace(/'/g, "''")}'`
			return `SELECT ${name} AS table_name, count(*)::int AS total FROM ${quoteIdent(table)}`
		})
		.join(' UNION ALL ')
	const result = await db.query<{ table_name: string; total: number }>(sql)
	return new Map(
		result.rows.map(function (row) {
			return [row.table_name, row.total]
		})
	)
}

/**
 * @name readLiveSchema
 * @description Reads tables, columns, keys, indexes and row counts from an in-browser Postgres database, so tables and columns created or dropped in the SQL console show up in the sidebar and grid.
 * @example
 * const schema = await readLiveSchema(db)
 */
export async function readLiveSchema(db: DemoDatabase): Promise<DatabaseSchema> {
	const [columns, indexes, foreignKeys] = await Promise.all([
		db.query<ColumnRow>(COLUMNS_SQL),
		db.query<IndexRow>(INDEXES_SQL),
		db.query<ForeignKeyRow>(FOREIGN_KEYS_SQL)
	])

	const references = new Map<string, ForeignKeyInfo>()
	for (const row of foreignKeys.rows) {
		references.set(`${row.table_name}.${row.column_name}`, {
			referenced_table: row.referenced_table,
			referenced_column: row.referenced_column,
			referenced_schema: 'public'
		})
	}

	const indexesByTable = new Map<string, IndexInfo[]>()
	for (const row of indexes.rows) {
		const list = indexesByTable.get(row.table_name) ?? []
		list.push({
			name: row.name,
			column_names: row.column_names,
			is_unique: row.is_unique,
			is_primary: row.is_primary
		})
		indexesByTable.set(row.table_name, list)
	}

	const tables = new Map<string, TableInfo>()
	for (const row of columns.rows) {
		const primaryKey =
			indexesByTable.get(row.table_name)?.find(function (index) {
				return index.is_primary
			})?.column_names ?? []
		const table = tables.get(row.table_name) ?? {
			name: row.table_name,
			schema: 'public',
			columns: [],
			primary_key_columns: primaryKey,
			indexes: indexesByTable.get(row.table_name) ?? []
		}
		table.columns.push({
			name: row.name,
			data_type: row.data_type,
			is_nullable: row.is_nullable,
			default_value: row.default_value,
			is_primary_key: primaryKey.includes(row.name),
			is_auto_increment: row.default_value?.startsWith('nextval(') ?? false,
			foreign_key: references.get(`${row.table_name}.${row.name}`) ?? null
		})
		tables.set(row.table_name, table)
	}

	const counts = await countRows(db, [...tables.keys()])
	for (const table of tables.values()) table.row_count_estimate = counts.get(table.name) ?? 0

	return { tables: [...tables.values()], schemas: ['public'], unique_columns: ['id'] }
}
