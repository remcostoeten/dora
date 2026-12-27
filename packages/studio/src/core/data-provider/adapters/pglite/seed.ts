import type { TableInfo } from '@studio/lib/bindings'

type Row = Record<string, unknown>

/**
 * @name quoteIdent
 * @description Quotes a Postgres identifier.
 * @example
 * quoteIdent('order_items')
 */
export function quoteIdent(name: string): string {
	return `"${name.replace(/"/g, '""')}"`
}

/**
 * @name sqlLiteral
 * @description Renders a fixture value as a Postgres literal: strings are quoted, objects become jsonb.
 * @example
 * sqlLiteral("O'Brien")
 */
export function sqlLiteral(value: unknown): string {
	if (value === null || value === undefined) return 'NULL'
	if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
	if (typeof value === 'bigint') return value.toString()
	if (typeof value === 'object') return `${quoteText(JSON.stringify(value))}::jsonb`
	return quoteText(String(value))
}

function quoteText(text: string): string {
	return `'${text.replace(/'/g, "''")}'`
}

function columnDefinition(column: TableInfo['columns'][number]): string {
	const type = column.data_type
	const parts = [quoteIdent(column.name), type]
	if (!column.is_nullable) parts.push('NOT NULL')
	if (!column.is_nullable && type.startsWith('timestamp')) parts.push('DEFAULT now()')
	return parts.join(' ')
}

function createTable(table: TableInfo): string {
	const lines = table.columns.map(columnDefinition)
	const primaryKey = table.primary_key_columns ?? []
	if (primaryKey.length > 0) lines.push(`PRIMARY KEY (${primaryKey.map(quoteIdent).join(', ')})`)
	return `CREATE TABLE ${quoteIdent(table.name)} (\n\t${lines.join(',\n\t')}\n);`
}

function createIndexes(table: TableInfo): string[] {
	return (table.indexes ?? [])
		.filter(function (index) {
			return !index.is_primary
		})
		.map(function (index) {
			const unique = index.is_unique ? 'UNIQUE ' : ''
			const columns = index.column_names.map(quoteIdent).join(', ')
			return `CREATE ${unique}INDEX ${quoteIdent(index.name)} ON ${quoteIdent(table.name)} (${columns});`
		})
}

function insertRows(table: TableInfo, rows: Row[]): string {
	if (rows.length === 0) return ''
	const columns = table.columns.map(function (column) {
		return column.name
	})
	const values = rows.map(function (row) {
		return `(${columns
			.map(function (column) {
				return sqlLiteral(row[column])
			})
			.join(', ')})`
	})
	return `INSERT INTO ${quoteIdent(table.name)} (${columns.map(quoteIdent).join(', ')}) VALUES\n${values.join(',\n')};`
}

function syncSequences(table: TableInfo): string[] {
	return table.columns
		.filter(function (column) {
			return column.data_type === 'serial' || column.data_type === 'bigserial'
		})
		.map(function (column) {
			const tableName = quoteText(quoteIdent(table.name))
			const columnName = quoteText(column.name)
			return `SELECT setval(pg_get_serial_sequence(${tableName}, ${columnName}), COALESCE((SELECT max(${quoteIdent(column.name)}) FROM ${quoteIdent(table.name)}), 0) + 1, false);`
		})
}

function skipOnError(statement: string): string {
	return `DO $seed$ BEGIN ${statement} EXCEPTION WHEN others THEN NULL; END $seed$;`
}

function foreignKeys(table: TableInfo): string[] {
	return table.columns.flatMap(function (column) {
		if (!column.foreign_key) return []
		const target = column.foreign_key
		const onDelete = column.is_nullable ? 'SET NULL' : 'CASCADE'
		return [
			skipOnError(
				`ALTER TABLE ${quoteIdent(table.name)} ADD FOREIGN KEY (${quoteIdent(column.name)}) REFERENCES ${quoteIdent(target.referenced_table)} (${quoteIdent(target.referenced_column)}) ON DELETE ${onDelete};`
			)
		]
	})
}

const EMPTY_DATABASE = `DO $seed$ DECLARE name text; BEGIN
	FOR name IN SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' LOOP
		EXECUTE format('DROP SCHEMA %I CASCADE', name);
	END LOOP;
END $seed$;
CREATE SCHEMA public;`

/**
 * @name buildSeedScript
 * @description Turns the demo schema and fixture rows into the SQL that replaces everything in an in-browser Postgres database with them.
 * @example
 * const script = buildSeedScript(schema.tables, (table) => MOCK_TABLE_DATA[`demo-ecommerce-001:${table}`] ?? [])
 */
export function buildSeedScript(tables: TableInfo[], rowsFor: (table: string) => Row[]): string {
	const statements = [EMPTY_DATABASE]
	for (const table of tables) {
		statements.push(createTable(table))
		statements.push(...createIndexes(table))
		const insert = insertRows(table, rowsFor(table.name))
		if (insert) statements.push(insert)
		statements.push(...syncSequences(table))
	}
	return [...statements, ...tables.flatMap(foreignKeys)].join('\n')
}
