import type { DatabaseType } from '@studio/features/connections/types'

export type EditableSelectProjection =
	| { kind: 'star' }
	| { kind: 'column'; sourceName: string; outputName: string }
	| { kind: 'expression'; outputName?: string }

export type EditableSelectTarget = {
	tableName: string
	schema?: string
	table: string
	alias?: string
	projections: EditableSelectProjection[]
}

type SqlToken =
	| { kind: 'word'; raw: string; upper: string }
	| { kind: 'quoted'; raw: string; unquoted: string }
	| { kind: 'literal'; raw: string }
	| { kind: 'symbol'; raw: string }

const DOLLAR_QUOTING = new Set<DatabaseType>(['postgres', 'cockroach', 'duckdb'])
const MYSQL_DIALECTS = new Set<DatabaseType>(['mysql', 'mariadb'])
const BRACKET_QUOTING = new Set<DatabaseType>(['sqlite', 'libsql', 'd1', 'mssql'])
const BACKTICK_QUOTING = new Set<DatabaseType>([
	'mysql',
	'mariadb',
	'sqlite',
	'libsql',
	'd1',
	'duckdb'
])

const WORD_PATTERN = /[\p{L}_][\p{L}\p{N}_$]*/uy
const NUMBER_PATTERN = /\d+(?:\.\d+)?(?:e[+-]?\d+)?/iy
const DOLLAR_TAG_PATTERN = /\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/uy

const POST_FROM_CLAUSES = new Set(['WHERE', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH'])

const FORBIDDEN_ALIAS_KEYWORDS = new Set([
	'JOIN',
	'INNER',
	'LEFT',
	'RIGHT',
	'FULL',
	'OUTER',
	'CROSS',
	'NATURAL',
	'STRAIGHT_JOIN',
	'APPLY',
	'LATERAL',
	'GROUP',
	'HAVING',
	'WINDOW',
	'QUALIFY',
	'UNION',
	'INTERSECT',
	'EXCEPT',
	'MINUS',
	'FOR',
	'INTO',
	'LOCK',
	'WITH',
	'SET',
	'VALUES',
	'RETURNING',
	'TABLESAMPLE',
	'PIVOT',
	'UNPIVOT',
	'USING',
	'ON',
	'WHERE',
	'ORDER',
	'LIMIT',
	'OFFSET',
	'FETCH',
	'ONLY'
])

const FORBIDDEN_TAIL_KEYWORDS = new Set([
	'UNION',
	'INTERSECT',
	'EXCEPT',
	'MINUS',
	'GROUP',
	'HAVING',
	'WINDOW',
	'QUALIFY',
	'INTO',
	'FOR',
	'LOCK',
	'JOIN',
	'RETURNING',
	'WITH',
	'SELECT',
	'TABLESAMPLE',
	'PIVOT',
	'UNPIVOT'
])

const NON_COLUMN_KEYWORDS = new Set([
	'NULL',
	'TRUE',
	'FALSE',
	'CURRENT_DATE',
	'CURRENT_TIME',
	'CURRENT_TIMESTAMP',
	'CURRENT_USER',
	'SESSION_USER',
	'USER',
	'LOCALTIME',
	'LOCALTIMESTAMP',
	'SYSDATE',
	'DEFAULT',
	'CASE',
	'CAST',
	'EXISTS',
	'NOT',
	'DISTINCT',
	'DISTINCTROW',
	'ALL',
	'SELECT',
	'FROM',
	'INTO'
])

const AGGREGATE_AND_SRF_FUNCTIONS = new Set([
	'COUNT',
	'COUNT_BIG',
	'SUM',
	'AVG',
	'MIN',
	'MAX',
	'GROUP_CONCAT',
	'STRING_AGG',
	'ARRAY_AGG',
	'JSON_AGG',
	'JSONB_AGG',
	'JSON_ARRAYAGG',
	'JSON_OBJECT_AGG',
	'JSONB_OBJECT_AGG',
	'JSON_OBJECTAGG',
	'JSON_GROUP_ARRAY',
	'JSON_GROUP_OBJECT',
	'BOOL_AND',
	'BOOL_OR',
	'EVERY',
	'BIT_AND',
	'BIT_OR',
	'BIT_XOR',
	'STD',
	'STDDEV',
	'STDDEV_POP',
	'STDDEV_SAMP',
	'VARIANCE',
	'VAR_POP',
	'VAR_SAMP',
	'PERCENTILE_CONT',
	'PERCENTILE_DISC',
	'MODE',
	'ANY_VALUE',
	'FIRST',
	'LAST',
	'ARG_MIN',
	'ARG_MAX',
	'LIST',
	'HISTOGRAM',
	'MEDIAN',
	'TOTAL',
	'XMLAGG',
	'CHECKSUM_AGG',
	'APPROX_COUNT_DISTINCT',
	'GROUPING',
	'UNNEST',
	'GENERATE_SERIES',
	'GENERATE_SUBSCRIPTS',
	'JSON_EACH',
	'JSON_EACH_TEXT',
	'JSONB_EACH',
	'JSONB_EACH_TEXT',
	'JSON_ARRAY_ELEMENTS',
	'JSONB_ARRAY_ELEMENTS',
	'JSON_ARRAY_ELEMENTS_TEXT',
	'JSONB_ARRAY_ELEMENTS_TEXT',
	'JSON_OBJECT_KEYS',
	'JSONB_OBJECT_KEYS',
	'JSON_TO_RECORDSET',
	'JSONB_TO_RECORDSET',
	'JSON_POPULATE_RECORDSET',
	'JSONB_POPULATE_RECORDSET',
	'REGEXP_MATCHES',
	'REGEXP_SPLIT_TO_TABLE',
	'STRING_TO_TABLE',
	'JSON_TABLE'
])

function matchAt(pattern: RegExp, text: string, index: number): string | null {
	pattern.lastIndex = index
	return pattern.exec(text)?.[0] ?? null
}

function findQuotedEnd(
	sql: string,
	start: number,
	close: string,
	allowBackslashEscape: boolean,
	rejectAmbiguousBackslash: boolean
): number {
	for (let index = start + 1; index < sql.length; index += 1) {
		const char = sql[index]
		if (char === '\\') {
			if (allowBackslashEscape) {
				index += 1
				continue
			}
			if (rejectAmbiguousBackslash && sql[index + 1] === close) {
				return -1
			}
		}
		if (char !== close) continue
		if (sql[index + 1] === close) {
			index += 1
			continue
		}
		return index + 1
	}
	return -1
}

function unquoteDelimited(raw: string, close: string): string {
	return raw
		.slice(1, -1)
		.split(close + close)
		.join(close)
}

function tokenizeSingleStatement(sql: string, databaseType?: DatabaseType): SqlToken[] | null {
	const isMySql = databaseType !== undefined && MYSQL_DIALECTS.has(databaseType)
	const hasDollarQuotes = databaseType === undefined || DOLLAR_QUOTING.has(databaseType)
	const hasBackticks = databaseType === undefined || BACKTICK_QUOTING.has(databaseType)
	const hasBrackets = databaseType === undefined || BRACKET_QUOTING.has(databaseType)

	const tokens: SqlToken[] = []
	let index = 0

	while (index < sql.length) {
		const char = sql[index]
		const next = sql[index + 1]

		if (/\s/.test(char)) {
			index += 1
			continue
		}

		// Line comments: -- (and # on MySQL/MariaDB)
		if ((char === '-' && next === '-') || (isMySql && char === '#')) {
			if (char === '-' && isMySql) {
				const after = sql[index + 2]
				if (after !== undefined && !/\s/.test(after)) {
					return null
				}
			}
			const lineEnd = sql.indexOf('\n', index)
			index = lineEnd === -1 ? sql.length : lineEnd + 1
			continue
		}

		// Block comments: reject unclosed, nested, and MySQL conditional comments
		if (char === '/' && next === '*') {
			const end = sql.indexOf('*/', index + 2)
			if (end === -1) return null
			const body = sql.slice(index + 2, end)
			if (body.includes('/*') || /^M?!/i.test(body)) {
				return null
			}
			index = end + 2
			continue
		}

		// Single-quoted string literal
		if (char === "'") {
			const previous = tokens[tokens.length - 1]
			const isPostgresEscape =
				previous?.kind === 'word' &&
				previous.upper === 'E' &&
				hasDollarQuotes &&
				index > 0 &&
				(sql[index - 1] === 'e' || sql[index - 1] === 'E')
			const end = findQuotedEnd(
				sql,
				index,
				"'",
				isMySql || isPostgresEscape,
				databaseType === undefined
			)
			if (end === -1) return null
			if (isPostgresEscape) {
				tokens.pop()
			}
			tokens.push({ kind: 'literal', raw: sql.slice(index, end) })
			index = end
			continue
		}

		// Dollar-quoted string literal
		if (char === '$') {
			const tag = matchAt(DOLLAR_TAG_PATTERN, sql, index)
			if (tag) {
				if (!hasDollarQuotes) return null
				const closeIndex = sql.indexOf(tag, index + tag.length)
				if (closeIndex === -1) return null
				const end = closeIndex + tag.length
				tokens.push({ kind: 'literal', raw: sql.slice(index, end) })
				index = end
				continue
			}
		}

		// Double-quoted identifier (or ambiguous string literal on MySQL/MariaDB)
		if (char === '"') {
			const end = findQuotedEnd(sql, index, '"', isMySql, false)
			if (end === -1) return null
			const raw = sql.slice(index, end)
			if (isMySql) {
				// On MySQL/MariaDB without knowing ANSI_QUOTES, do not trust "..." as an identifier.
				tokens.push({ kind: 'literal', raw })
			} else {
				const unquoted = unquoteDelimited(raw, '"')
				if (!unquoted) return null
				tokens.push({ kind: 'quoted', raw, unquoted })
			}
			index = end
			continue
		}

		// Backtick-quoted identifier
		if (char === '`') {
			if (!hasBackticks) return null
			const end = findQuotedEnd(sql, index, '`', false, false)
			if (end === -1) return null
			const raw = sql.slice(index, end)
			const unquoted = unquoteDelimited(raw, '`')
			if (!unquoted) return null
			tokens.push({ kind: 'quoted', raw, unquoted })
			index = end
			continue
		}

		// Bracket-quoted identifier
		if (char === '[') {
			if (!hasBrackets) return null
			const end = findQuotedEnd(sql, index, ']', false, false)
			if (end === -1) return null
			const raw = sql.slice(index, end)
			const unquoted = unquoteDelimited(raw, ']')
			if (!unquoted) return null
			tokens.push({ kind: 'quoted', raw, unquoted })
			index = end
			continue
		}

		// Word (identifier or keyword)
		const word = matchAt(WORD_PATTERN, sql, index)
		if (word) {
			const raw =
				databaseType === 'postgres' || databaseType === 'cockroach'
					? word.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
					: word
			tokens.push({ kind: 'word', raw, upper: word.toUpperCase() })
			index += word.length
			continue
		}

		// Numeric literal
		const num = matchAt(NUMBER_PATTERN, sql, index)
		if (num) {
			tokens.push({ kind: 'literal', raw: num })
			index += num.length
			continue
		}

		tokens.push({ kind: 'symbol', raw: char })
		index += 1
	}

	if (tokens.length === 0) return null
	const lastToken = tokens[tokens.length - 1]
	if (lastToken?.kind === 'symbol' && lastToken.raw === ';') {
		tokens.pop()
	}
	if (tokens.length === 0) return null

	// Reject multi-statement SQL
	if (tokens.some((token) => token.kind === 'symbol' && token.raw === ';')) {
		return null
	}

	return tokens
}

function tokenIdentifier(token: SqlToken | undefined): string | null {
	if (!token) return null
	if (token.kind === 'quoted') return token.unquoted
	if (token.kind === 'word') return token.raw
	return null
}

function isWord(token: SqlToken | undefined, keyword: string): boolean {
	return token?.kind === 'word' && token.upper === keyword
}

function isSymbol(token: SqlToken | undefined, symbol: string): boolean {
	return token?.kind === 'symbol' && token.raw === symbol
}

function parseTableRef(
	tokens: SqlToken[],
	startIndex: number
): { schema?: string; table: string; tableName: string; nextIndex: number } | null {
	const firstToken = tokens[startIndex]
	const first = tokenIdentifier(firstToken)
	if (!first) return null
	if (firstToken.kind === 'word' && FORBIDDEN_ALIAS_KEYWORDS.has(firstToken.upper)) {
		return null
	}

	if (isSymbol(tokens[startIndex + 1], '.')) {
		const second = tokenIdentifier(tokens[startIndex + 2])
		if (!second) return null
		// Reject 3-part catalog.schema.table references we cannot safely resolve
		if (isSymbol(tokens[startIndex + 3], '.')) return null
		return {
			schema: first,
			table: second,
			tableName: `${first}.${second}`,
			nextIndex: startIndex + 3
		}
	}

	return {
		table: first,
		tableName: first,
		nextIndex: startIndex + 1
	}
}

function findMatchingParen(tokens: SqlToken[], openIndex: number): number {
	let depth = 0
	for (let index = openIndex; index < tokens.length; index += 1) {
		if (isSymbol(tokens[index], '(')) depth += 1
		else if (isSymbol(tokens[index], ')')) {
			depth -= 1
			if (depth === 0) return index
		}
	}
	return -1
}

function fieldContainsRowChangingCall(field: SqlToken[]): boolean {
	for (let index = 0; index < field.length; index += 1) {
		const token = field[index]
		if (token.kind === 'word' && token.upper === 'INTO') return true

		const fnName = tokenIdentifier(token)?.toUpperCase()
		if (fnName && AGGREGATE_AND_SRF_FUNCTIONS.has(fnName) && isSymbol(field[index + 1], '(')) {
			const closeIndex = findMatchingParen(field, index + 1)
			if (closeIndex === -1) return true
			// A window function `AGG(...) [FILTER (...)] OVER (...)` preserves 1-to-1 rows.
			let afterIndex = closeIndex + 1
			if (isWord(field[afterIndex], 'FILTER') && isSymbol(field[afterIndex + 1], '(')) {
				const filterClose = findMatchingParen(field, afterIndex + 1)
				if (filterClose === -1) return true
				afterIndex = filterClose + 1
			}
			if (!isWord(field[afterIndex], 'OVER')) {
				return true
			}
		}
	}
	return false
}

function sameIdentifier(left: string, right: string, exact: boolean) {
	return exact ? left === right : left.toLowerCase() === right.toLowerCase()
}

function matchesTableQualifier(
	qualifier: string,
	table: { schema?: string; table: string; alias?: string; exact: boolean }
): boolean {
	const expected = table.alias ?? table.table
	return sameIdentifier(qualifier, expected, table.exact)
}

function extractTrailingAlias(field: SqlToken[]): string | undefined {
	if (field.length < 2) return undefined
	const last = field[field.length - 1]
	const lastIdent = tokenIdentifier(last)
	if (!lastIdent) return undefined
	if (last?.kind === 'word' && NON_COLUMN_KEYWORDS.has(last.upper)) return undefined

	const prev = field[field.length - 2]
	if (isWord(prev, 'AS')) {
		return lastIdent
	}
	// Bare alias after closing paren, literal, or identifier: e.g. `lower(name) name`
	if (
		prev &&
		(isSymbol(prev, ')') ||
			prev.kind === 'literal' ||
			prev.kind === 'word' ||
			prev.kind === 'quoted')
	) {
		return lastIdent
	}
	return undefined
}

function parseProjectionField(
	field: SqlToken[],
	table: { schema?: string; table: string; alias?: string; exact: boolean }
): EditableSelectProjection | null {
	if (field.length === 0) return null
	if (fieldContainsRowChangingCall(field)) return null

	// Bare `*`
	if (field.length === 1 && isSymbol(field[0], '*')) {
		return { kind: 'star' }
	}

	// `qualifier.*`
	if (field.length === 3 && isSymbol(field[1], '.') && isSymbol(field[2], '*')) {
		const qualifier = tokenIdentifier(field[0])
		if (!qualifier || !matchesTableQualifier(qualifier, table)) return null
		return { kind: 'star' }
	}

	// `schema.table.*` (valid only when table has no alias)
	if (
		field.length === 5 &&
		isSymbol(field[1], '.') &&
		isSymbol(field[3], '.') &&
		isSymbol(field[4], '*')
	) {
		if (table.alias || !table.schema) return null
		const schemaQual = tokenIdentifier(field[0])
		const tableQual = tokenIdentifier(field[2])
		if (
			!schemaQual ||
			!tableQual ||
			!sameIdentifier(schemaQual, table.schema, table.exact) ||
			!sameIdentifier(tableQual, table.table, table.exact)
		) {
			return null
		}
		return { kind: 'star' }
	}

	// Any other `*` at top-level that wasn't matched as valid table.* (e.g. `other.*`)
	if (field.some((token, idx) => isSymbol(token, '*') && isSymbol(field[idx - 1], '.'))) {
		return null
	}

	// Try plain column reference: [qualifier.]column [[AS] alias]
	let colIndex = 0
	if (field.length >= 5 && isSymbol(field[1], '.') && isSymbol(field[3], '.')) {
		if (!table.alias && table.schema) {
			const schemaQual = tokenIdentifier(field[0])
			const tableQual = tokenIdentifier(field[2])
			if (
				schemaQual &&
				tableQual &&
				sameIdentifier(schemaQual, table.schema, table.exact) &&
				sameIdentifier(tableQual, table.table, table.exact)
			) {
				colIndex = 4
			} else {
				return { kind: 'expression', outputName: extractTrailingAlias(field) }
			}
		} else {
			return { kind: 'expression', outputName: extractTrailingAlias(field) }
		}
	} else if (field.length >= 3 && isSymbol(field[1], '.')) {
		const qualifier = tokenIdentifier(field[0])
		if (qualifier && matchesTableQualifier(qualifier, table)) {
			colIndex = 2
		} else {
			return { kind: 'expression', outputName: extractTrailingAlias(field) }
		}
	}

	const colToken = field[colIndex]
	const sourceName = tokenIdentifier(colToken)
	const isPlainColumnName =
		sourceName !== null &&
		!(colToken.kind === 'word' && NON_COLUMN_KEYWORDS.has(colToken.upper))

	if (isPlainColumnName) {
		const rest = field.slice(colIndex + 1)
		if (rest.length === 0) {
			return { kind: 'column', sourceName, outputName: sourceName }
		}
		if (rest.length === 2 && isWord(rest[0], 'AS')) {
			const outputName = tokenIdentifier(rest[1])
			if (outputName) {
				return { kind: 'column', sourceName, outputName }
			}
		}
		if (rest.length === 1) {
			const outputName = tokenIdentifier(rest[0])
			if (
				outputName &&
				!(rest[0].kind === 'word' && NON_COLUMN_KEYWORDS.has(rest[0].upper))
			) {
				return { kind: 'column', sourceName, outputName }
			}
		}
	}

	return { kind: 'expression', outputName: extractTrailingAlias(field) }
}

/**
 * Proves whether a SQL query is a plain single-statement SELECT from one table
 * with no CTEs, joins, subqueries in FROM, set operations, DISTINCT, GROUP BY,
 * or ungrouped aggregates, and returns its table and column projections.
 */
export function analyzeEditableSelect(
	sql: string,
	databaseType?: DatabaseType
): EditableSelectTarget | null {
	const tokens = tokenizeSingleStatement(sql, databaseType)
	if (!tokens) return null
	if (!isWord(tokens[0], 'SELECT')) return null
	// SQL Server reads "name" as text instead of a column under SET QUOTED_IDENTIFIER OFF.
	if (databaseType === 'mssql' && tokens.some((token) => token.raw.startsWith('"'))) return null

	let index = 1
	if (isWord(tokens[index], 'ALL')) {
		index += 1
	}
	if (isWord(tokens[index], 'DISTINCT') || isWord(tokens[index], 'DISTINCTROW')) {
		return null
	}

	// Optional MSSQL `SELECT TOP n` / `SELECT TOP (n)`
	if (isWord(tokens[index], 'TOP') && (!databaseType || databaseType === 'mssql')) {
		index += 1
		if (
			isSymbol(tokens[index], '(') &&
			tokens[index + 1]?.kind === 'literal' &&
			/^\d+$/.test(tokens[index + 1].raw) &&
			isSymbol(tokens[index + 2], ')')
		) {
			index += 3
		} else if (tokens[index]?.kind === 'literal' && /^\d+$/.test(tokens[index].raw)) {
			index += 1
		} else {
			return null
		}
		if (isWord(tokens[index], 'PERCENT') || isWord(tokens[index], 'WITH')) {
			return null
		}
	}

	// Collect projection fields up to top-level FROM
	const rawFields: SqlToken[][] = [[]]
	let depth = 0
	let fromIndex = -1

	for (; index < tokens.length; index += 1) {
		const token = tokens[index]
		if (depth === 0 && isWord(token, 'FROM')) {
			fromIndex = index
			break
		}
		if (depth === 0 && isSymbol(token, ',')) {
			rawFields.push([])
			continue
		}
		if (isSymbol(token, '(')) depth += 1
		if (isSymbol(token, ')')) {
			depth -= 1
			if (depth < 0) return null
		}
		rawFields[rawFields.length - 1].push(token)
	}

	if (fromIndex === -1 || depth !== 0) return null
	if (rawFields.some((field) => field.length === 0)) return null

	// Parse the single FROM table reference
	const tableRef = parseTableRef(tokens, fromIndex + 1)
	if (!tableRef) return null

	let tailIndex = tableRef.nextIndex
	let alias: string | undefined

	const tailToken = tokens[tailIndex]
	if (tailToken && !(tailToken.kind === 'word' && POST_FROM_CLAUSES.has(tailToken.upper))) {
		if (isWord(tailToken, 'AS')) {
			tailIndex += 1
			const aliasToken = tokens[tailIndex]
			const aliasIdent = tokenIdentifier(aliasToken)
			if (
				!aliasIdent ||
				(aliasToken?.kind === 'word' && FORBIDDEN_ALIAS_KEYWORDS.has(aliasToken.upper))
			) {
				return null
			}
			alias = aliasIdent
			tailIndex += 1
		} else {
			const aliasIdent = tokenIdentifier(tailToken)
			if (
				!aliasIdent ||
				(tailToken.kind === 'word' && FORBIDDEN_ALIAS_KEYWORDS.has(tailToken.upper))
			) {
				return null
			}
			alias = aliasIdent
			tailIndex += 1
		}
	}

	// After table [AS alias], only end-of-query or WHERE/ORDER/LIMIT/OFFSET/FETCH is allowed
	if (tailIndex < tokens.length) {
		const nextToken = tokens[tailIndex]
		if (nextToken.kind !== 'word' || !POST_FROM_CLAUSES.has(nextToken.upper)) {
			return null
		}
	}

	// Scan remaining clauses for balanced parens and forbidden top-level clauses
	depth = 0
	for (let i = tailIndex; i < tokens.length; i += 1) {
		const token = tokens[i]
		if (isSymbol(token, '(')) {
			depth += 1
			continue
		}
		if (isSymbol(token, ')')) {
			depth -= 1
			if (depth < 0) return null
			continue
		}
		if (depth === 0 && token.kind === 'word') {
			if (FORBIDDEN_TAIL_KEYWORDS.has(token.upper)) {
				return null
			}
			if (token.upper === 'FROM' && !isWord(tokens[i - 1], 'DISTINCT')) {
				return null
			}
		}
	}
	if (depth !== 0) return null

	const tableInfo = {
		schema: tableRef.schema,
		table: tableRef.table,
		alias,
		exact: databaseType === 'postgres' || databaseType === 'cockroach'
	}
	const projections: EditableSelectProjection[] = []
	for (const field of rawFields) {
		const parsed = parseProjectionField(field, tableInfo)
		if (!parsed) return null
		projections.push(parsed)
	}

	return {
		tableName: tableRef.tableName,
		schema: tableRef.schema,
		table: tableRef.table,
		alias,
		projections
	}
}

function unquoteIdentifierPart(part: string): string {
	const trimmed = part.trim()
	if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
		return trimmed.slice(1, -1).replace(/""/g, '"')
	}
	return trimmed
}

function normalizeIdentifier(identifier: string): string | undefined {
	const trimmed = identifier.trim()
	if (!trimmed) return undefined

	const parts = trimmed.split('.').map(unquoteIdentifierPart).filter(Boolean)
	if (parts.length === 0 || parts.length > 2) return undefined

	return parts.join('.')
}

function extractSingleDrizzleTable(query: string): string | undefined {
	const match = query.match(/\.from\(\s*([^)]+?)\s*\)/)
	if (!match) return undefined

	const candidate = match[1].replace(/\s+/g, ' ').trim()
	if (!candidate || candidate.startsWith('(') || candidate.includes(',')) return undefined
	if (/\bjoin\b/i.test(candidate)) return undefined

	return normalizeIdentifier(candidate)
}

/**
 * Identifies a single source table for display counts and mock-adapter reads.
 * Do not use this alone to authorize row edits — use `analyzeEditableSelect`.
 */
export function extractMutationSourceTable(
	query: string,
	databaseType?: DatabaseType
): string | undefined {
	const trimmed = query.trim()
	if (!trimmed) return undefined

	const drizzleTable = extractSingleDrizzleTable(trimmed)
	if (drizzleTable) return drizzleTable

	const tokens = tokenizeSingleStatement(trimmed, databaseType)
	if (!tokens) return undefined

	if (isWord(tokens[0], 'SELECT')) {
		let depth = 0
		let fromIndex = -1
		for (let i = 1; i < tokens.length; i += 1) {
			if (isSymbol(tokens[i], '(')) depth += 1
			else if (isSymbol(tokens[i], ')')) {
				depth -= 1
				if (depth < 0) return undefined
			} else if (depth === 0 && isWord(tokens[i], 'FROM')) {
				fromIndex = i
				break
			}
		}
		if (fromIndex === -1 || depth !== 0) return undefined
		const tableRef = parseTableRef(tokens, fromIndex + 1)
		if (!tableRef) return undefined
		const after = tokens[tableRef.nextIndex]
		if (isSymbol(after, ',')) return undefined
		if (after?.kind === 'word' && /\bJOIN\b/i.test(after.upper)) return undefined
		// Also reject comma or JOIN right after an alias
		const afterNext = tokens[tableRef.nextIndex + 1]
		const afterAlias = isWord(after, 'AS') ? tokens[tableRef.nextIndex + 2] : afterNext
		if (
			after &&
			!(after.kind === 'word' && POST_FROM_CLAUSES.has(after.upper)) &&
			(isSymbol(afterAlias, ',') ||
				(afterAlias?.kind === 'word' &&
					(afterAlias.upper === 'JOIN' ||
						afterAlias.upper === 'INNER' ||
						afterAlias.upper === 'LEFT' ||
						afterAlias.upper === 'RIGHT' ||
						afterAlias.upper === 'FULL' ||
						afterAlias.upper === 'OUTER' ||
						afterAlias.upper === 'CROSS' ||
						afterAlias.upper === 'NATURAL')))
		) {
			return undefined
		}
		return tableRef.tableName
	}

	if (isWord(tokens[0], 'UPDATE')) {
		return parseTableRef(tokens, 1)?.tableName
	}
	if (isWord(tokens[0], 'DELETE') && isWord(tokens[1], 'FROM')) {
		return parseTableRef(tokens, 2)?.tableName
	}
	if (isWord(tokens[0], 'INSERT') && isWord(tokens[1], 'INTO')) {
		return parseTableRef(tokens, 2)?.tableName
	}

	return undefined
}
