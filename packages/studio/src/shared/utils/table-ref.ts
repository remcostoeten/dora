type TableRefLike = {
	name: string
	schema?: string | null
}

export type TableDialect =
	| 'postgres'
	| 'cockroach'
	| 'mysql'
	| 'mariadb'
	| 'sqlite'
	| 'duckdb'
	| 'libsql'
	| 'd1'
	| 'posthog'
	| 'mssql'

export type TableRefParts = {
	schemaName: string | null
	tableName: string
}

function dialectUsesSchemas(dialect?: TableDialect): boolean {
	return (
		dialect === 'postgres' ||
		dialect === 'cockroach' ||
		dialect === 'mysql' ||
		dialect === 'mariadb' ||
		dialect === 'duckdb' ||
		dialect === 'mssql'
	)
}

// Index of the schema/table separator, skipping over quoted spans so a dot
// inside `"weird.schema"` is not mistaken for the separator. Doubled quotes
// ("" / `` / ]]) are escapes and do not close the span.
function findSeparatorIndex(value: string): number {
	let index = 0

	while (index < value.length) {
		const char = value[index]

		if (char === '"' || char === '`' || char === '[') {
			const close = char === '[' ? ']' : char
			index++
			while (index < value.length) {
				if (value[index] === close) {
					if (value[index + 1] === close) {
						index += 2
						continue
					}
					index++
					break
				}
				index++
			}
			continue
		}

		if (char === '.') return index
		index++
	}

	return -1
}

// Quotes an identifier, doubling any embedded quote characters. An already
// quoted identifier is returned unchanged so callers can pass through
// user-supplied quoting.
function quoteIdentifier(value: string, quote: '"' | '`'): string {
	const trimmed = value.trim()

	if (trimmed.length >= 2 && trimmed.startsWith(quote) && trimmed.endsWith(quote)) {
		return trimmed
	}

	return `${quote}${trimmed.split(quote).join(quote + quote)}${quote}`
}

function quoteBracketIdentifier(value: string): string {
	const trimmed = value.trim()

	if (trimmed.length >= 2 && trimmed.startsWith('[') && trimmed.endsWith(']')) {
		return trimmed
	}

	return `[${trimmed.split(']').join(']]')}]`
}

export function getTableRefParts(value: string): TableRefParts {
	const separatorIndex = findSeparatorIndex(value)
	if (separatorIndex === -1) {
		return {
			schemaName: null,
			tableName: value
		}
	}

	return {
		schemaName: value.slice(0, separatorIndex) || null,
		tableName: value.slice(separatorIndex + 1)
	}
}

export function getTableRefId(table: TableRefLike): string {
	if (table.schema) {
		return `${table.schema}.${table.name}`
	}

	return table.name
}

export function getTableSqlIdentifier(
	table: string | TableRefLike,
	dialect?: TableDialect
): string {
	const parts =
		typeof table === 'string'
			? getTableRefParts(table)
			: {
					schemaName: table.schema ?? null,
					tableName: table.name
				}

	if (dialect === 'mysql' || dialect === 'mariadb') {
		if (parts.schemaName) {
			return `${quoteIdentifier(parts.schemaName, '`')}.${quoteIdentifier(parts.tableName, '`')}`
		}

		return quoteIdentifier(parts.tableName, '`')
	}

	if (dialect === 'mssql') {
		if (parts.schemaName) {
			return `${quoteBracketIdentifier(parts.schemaName)}.${quoteBracketIdentifier(parts.tableName)}`
		}

		return quoteBracketIdentifier(parts.tableName)
	}

	if (parts.schemaName && (dialect === undefined || dialectUsesSchemas(dialect))) {
		return `${quoteIdentifier(parts.schemaName, '"')}.${quoteIdentifier(parts.tableName, '"')}`
	}

	return quoteIdentifier(parts.tableName, '"')
}

// Quotes a bare column name for the given dialect. MySQL/MariaDB use backticks,
// everything else (and the unknown/default case) uses ANSI double quotes. An
// already-quoted identifier (starts with the dialect's quote char) is returned
// unchanged so callers can pass through user-supplied quoting.
export function getColumnSqlIdentifier(column: string, dialect?: TableDialect): string {
	if (dialect === 'mysql' || dialect === 'mariadb') {
		return quoteIdentifier(column, '`')
	}

	if (dialect === 'mssql') {
		return quoteBracketIdentifier(column)
	}

	return quoteIdentifier(column, '"')
}

/**
 * @name buildRenameTableSql
 * @description Builds the statement that renames a table in place for the
 * given dialect. SQL Server has no ALTER TABLE rename and goes through
 * sp_rename, which takes the new name unquoted.
 *
 * @example
 * buildRenameTableSql('dbo.users', 'members', 'mssql')
 * // "EXEC sp_rename N'[dbo].[users]', N'members'"
 */
export function buildRenameTableSql(
	table: string,
	newName: string,
	dialect?: TableDialect
): string {
	const current = getTableSqlIdentifier(table, dialect)

	if (dialect === 'mssql') {
		const escape = (value: string) => value.split("'").join("''")
		return `EXEC sp_rename N'${escape(current)}', N'${escape(newName.trim())}'`
	}

	if (dialect === 'mysql' || dialect === 'mariadb') {
		const { schemaName } = getTableRefParts(table)
		const target = getTableSqlIdentifier({ name: newName, schema: schemaName }, dialect)
		return `RENAME TABLE ${current} TO ${target}`
	}

	return `ALTER TABLE ${current} RENAME TO ${getColumnSqlIdentifier(newName, dialect)}`
}

// Builds the `ALTER TABLE ... DROP COLUMN` statement for the given dialect.
//
// All dialects Dora supports run an engine new enough for native DROP COLUMN:
//   - Postgres / Cockroach: `ALTER TABLE t DROP COLUMN "c"`
//   - MySQL / MariaDB:       `ALTER TABLE t DROP COLUMN \`c\``
//   - SQLite / LibSQL:       native since SQLite 3.35 (2021); the bundled
//     `libsql-rusqlite` / `libsql` engines are well past that.
//
// `IF EXISTS` on the column is intentionally NOT emitted: Postgres supports it
// but MySQL/SQLite do not, so a missing column surfaces as a clear error rather
// than a silent no-op. The destructive confirm happens in the UI dialog.
export function buildDropColumnSql(table: string, column: string, dialect?: TableDialect): string {
	const tableId = getTableSqlIdentifier(table, dialect)
	const columnId = getColumnSqlIdentifier(column, dialect)
	return `ALTER TABLE ${tableId} DROP COLUMN ${columnId}`
}
