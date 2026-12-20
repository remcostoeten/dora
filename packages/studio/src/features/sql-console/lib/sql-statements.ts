import type { DatabaseType } from '@studio/features/connections/types'
import type { StatementLookup } from './run-statement'

type TokenKind = 'word' | 'quoted' | 'literal' | 'symbol'

type SqlToken = {
	kind: TokenKind
	value: string
	depth: number
}

export type SqlStatement = {
	text: string
	startLine: number
	endLine: number
	tokens: SqlToken[]
	isReliable: boolean
}

type Draft = {
	text: string
	startLine: number
	endLine: number
	tokens: SqlToken[]
	blockDepth: number
	bodyEnd: number | null
	batch: number
}

const DOLLAR_QUOTING = new Set<DatabaseType>(['postgres', 'cockroach', 'duckdb'])
const BACKSLASH_ESCAPES = new Set<DatabaseType>(['mysql', 'mariadb'])
const BRACKET_QUOTING = new Set<DatabaseType>(['sqlite', 'libsql', 'd1', 'mssql'])

const WHITESPACE = /\s+/y
const WORD = /[@#]?[\p{L}_][\p{L}\p{N}_$]*/uy
const NUMBER = /\d[\w.]*/y
const DOLLAR_TAG = /\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/uy

const ROUTINE_KINDS = new Set(['TRIGGER', 'PROCEDURE', 'PROC', 'FUNCTION', 'EVENT'])
// `END IF;` and friends close a control statement, not the routine body.
const CONTROL_END = /\s+(?:IF|WHILE|LOOP|REPEAT|FOR)\b/iy
const CONTROL_START = /^(?:IF|WHILE|LOOP|REPEAT|CASE)$/
const NOT_CONTROL = /\s*(?:\(|EXISTS\b|NOT\b)/iy
const BATCH_WORDS = new Set(['DECLARE', 'BEGIN', 'IF', 'WHILE', 'GOTO', 'TRY'])

const QUERY_VERBS = new Set([
	'SELECT',
	'INSERT',
	'UPDATE',
	'DELETE',
	'MERGE',
	'REPLACE',
	'WITH',
	'VALUES',
	'TABLE',
	'EXPLAIN'
])
const MAIN_VERBS = new Set([
	'SELECT',
	'INSERT',
	'UPDATE',
	'DELETE',
	'MERGE',
	'REPLACE',
	'VALUES',
	'TABLE'
])
const INSERT_SOURCES = new Set(['SELECT', 'WITH', 'VALUES', 'TABLE', 'SET'])
const STARTERS = new Set([
	'SELECT',
	'INSERT',
	'UPDATE',
	'DELETE',
	'MERGE',
	'REPLACE',
	'WITH',
	'CREATE',
	'ALTER',
	'DROP',
	'TRUNCATE',
	'GRANT',
	'REVOKE',
	'CALL',
	'EXEC',
	'EXECUTE',
	'DO',
	'BEGIN',
	'COMMIT',
	'ROLLBACK',
	'VACUUM',
	'ANALYZE',
	'ATTACH',
	'DETACH',
	'PRAGMA',
	'COPY',
	'SET',
	'RENAME',
	'EXPLAIN'
])
const STARTERS_AFTER_DDL = new Set([
	'SELECT',
	'INSERT',
	'UPDATE',
	'DELETE',
	'MERGE',
	'TRUNCATE',
	'CREATE'
])
const SCHEMA_OBJECTS = new Set(['TABLE', 'VIEW', 'DATABASE', 'SCHEMA', 'FUNCTION', 'PROCEDURE'])
const CANNOT_END_STATEMENT = new Set([
	'SELECT',
	'FROM',
	'WHERE',
	'AND',
	'OR',
	'NOT',
	'ON',
	'BY',
	'IN',
	'AS',
	'SET',
	'INTO',
	'JOIN',
	'UNION',
	'ALL',
	'DISTINCT',
	'EXCEPT',
	'INTERSECT',
	'MINUS',
	'THEN',
	'ELSE',
	'WHEN',
	'CASE',
	'DO',
	'FOR',
	'KEY',
	'OF',
	'BEFORE',
	'AFTER',
	'INSTEAD',
	'GRANT',
	'REVOKE',
	'LIKE',
	'ILIKE',
	'BETWEEN',
	'IS',
	'HAVING',
	'USING',
	'WITH',
	'RECURSIVE',
	'LIMIT',
	'OFFSET',
	'INTERVAL'
])

function matchAt(pattern: RegExp, text: string, index: number): string | null {
	pattern.lastIndex = index
	return pattern.exec(text)?.[0] ?? null
}

function findQuoteEnd(sql: string, start: number, close: string, hasEscapes: boolean): number {
	for (let index = start + 1; index < sql.length; index += 1) {
		if (hasEscapes && sql[index] === '\\') {
			index += 1
			continue
		}
		if (sql[index] !== close) continue
		if (sql[index + 1] !== close) return index + 1
		index += 1
	}
	return -1
}

function createDraft(batch: number): Draft {
	return {
		text: '',
		startLine: 0,
		endLine: 0,
		tokens: [],
		blockDepth: 0,
		bodyEnd: null,
		batch
	}
}

function isRoutine(tokens: SqlToken[]): boolean {
	const first = tokens[0]?.value
	if (first !== 'CREATE' && first !== 'ALTER') return false
	return tokens
		.slice(1, 12)
		.some((token) => token.kind === 'word' && ROUTINE_KINDS.has(token.value))
}

function canEndStatement(tokens: SqlToken[], index: number): boolean {
	const token = tokens[index]
	if (token.kind === 'symbol')
		return token.value === ')' || token.value === ']' || token.value === '*'
	if (token.kind !== 'word') return true
	if (token.value === 'ON') {
		const before = tokens[index - 1]?.value
		return before === '=' || before === 'TO'
	}
	return !CANNOT_END_STATEMENT.has(token.value)
}

function isStarter(tokens: SqlToken[], index: number, starters: Set<string>): boolean {
	const { value } = tokens[index]
	const next = tokens[index + 1]
	if ((value === 'DROP' || value === 'ALTER') && starters === STARTERS_AFTER_DDL) {
		return next !== undefined && SCHEMA_OBJECTS.has(next.value)
	}
	if (!starters.has(value)) return false
	if (value === 'SELECT') return true
	if (next?.value === '(') return false
	if (value === 'DO') return next?.kind === 'literal'
	if (value === 'WITH') {
		if (next?.value === 'RECURSIVE') return true
		const following = tokens[index + 2]?.value
		return next?.value !== 'ORDINALITY' && (following === 'AS' || following === '(')
	}
	return true
}

/**
 * The backend runs statements back to back even without a `;` between them, so
 * a second statement hiding in the same text has to be noticed here.
 */
function hasSecondStatement(tokens: SqlToken[]): boolean {
	const first = tokens[0]
	const isQuery = first.value === '(' || QUERY_VERBS.has(first.value)
	const starters = isQuery ? STARTERS : STARTERS_AFTER_DDL
	let awaitsMain = first.value === 'WITH' || first.value === 'EXPLAIN'
	let awaitsSource = first.value === 'INSERT' || first.value === 'REPLACE'
	let awaitsSet = first.value === 'UPDATE'

	for (let index = 1; index < tokens.length; index += 1) {
		const { kind, value, depth } = tokens[index]
		if (kind !== 'word' || depth !== 0) continue

		const startsClause =
			(awaitsMain && (MAIN_VERBS.has(value) || value === 'WITH')) ||
			(awaitsSource && INSERT_SOURCES.has(value)) ||
			(awaitsSet && value === 'SET')
		if (
			!startsClause &&
			isStarter(tokens, index, starters) &&
			canEndStatement(tokens, index - 1)
		) {
			return true
		}

		if (startsClause && value !== 'SET') {
			awaitsMain = false
			awaitsSource = value === 'INSERT' || value === 'REPLACE'
		}
		if (startsClause && value === 'SET') {
			awaitsSource = false
			awaitsSet = false
		}
		if (value === 'WITH' && isStarter(tokens, index, STARTERS)) awaitsMain = true
		if (value === 'UPDATE') awaitsSet = true
	}
	return false
}

function finishDraft(draft: Draft, isReliable: boolean): SqlStatement {
	const bodyTokens = draft.bodyEnd === null ? draft.tokens : draft.tokens.slice(draft.bodyEnd)
	const isSingle =
		draft.bodyEnd === null ? !hasSecondStatement(draft.tokens) : bodyTokens.length === 0
	return {
		text: draft.text.trim(),
		startLine: draft.startLine,
		endLine: draft.endLine,
		tokens: draft.tokens,
		isReliable: isReliable && isSingle
	}
}

/**
 * @name readSqlStatements
 * @description Splits SQL into its statements with the lines each one covers,
 * respecting strings, quoted identifiers, comments, dollar quotes and routine
 * bodies. Comments are left out of `text`. A statement whose boundaries cannot
 * be proven has `isReliable` false and must not be run on its own.
 *
 * @example
 * readSqlStatements('SELECT 1;\nDELETE FROM a\nWHERE id = 1', 'postgres')[1].startLine // 2
 */
export function readSqlStatements(sql: string, databaseType?: DatabaseType): SqlStatement[] {
	const type = databaseType ?? 'postgres'
	const hasDollarQuotes = DOLLAR_QUOTING.has(type)
	const hasBackslashes = BACKSLASH_ESCAPES.has(type)
	const hasBrackets = BRACKET_QUOTING.has(type)
	const isMssql = type === 'mssql'

	const statements: SqlStatement[] = []
	const batches: number[] = []
	const unsafeBatches = new Set<number>()
	let draft = createDraft(0)
	let batch = 0
	let depth = 0
	let line = 1
	let index = 0

	function advance(end: number): void {
		for (; index < end; index += 1) {
			if (sql[index] === '\n') line += 1
		}
	}

	function addToken(kind: TokenKind, end: number, value = sql.slice(index, end)): void {
		if (draft.tokens.length === 0) draft.startLine = line
		draft.tokens.push({ kind, value, depth })
		draft.text += sql.slice(index, end)
		advance(end)
		draft.endLine = line
	}

	function closeStatement(isReliable = true): void {
		if (draft.tokens.length > 0) {
			statements.push(finishDraft(draft, isReliable))
			batches.push(draft.batch)
		}
		draft = createDraft(batch)
		depth = 0
	}

	function giveUp(): void {
		if (draft.tokens.length === 0) draft.startLine = line
		draft.text += sql.slice(index)
		advance(sql.length)
		statements.push({
			text: draft.text.trim(),
			startLine: draft.startLine,
			endLine: line,
			tokens: draft.tokens,
			isReliable: false
		})
		batches.push(draft.batch)
		draft = createDraft(batch)
	}

	function trackRoutineBody(word: string, end: number): boolean {
		if (!isRoutine(draft.tokens)) return true
		const previous = draft.tokens[draft.tokens.length - 1]?.value
		if (word === 'BEGIN' && depth === 0) {
			draft.blockDepth += 1
			return true
		}
		if (draft.blockDepth === 0) {
			const opensControl = CONTROL_START.test(word) && !matchAt(NOT_CONTROL, sql, end)
			return !(hasBackslashes && opensControl)
		}
		if (word === 'CASE' && previous !== 'END') draft.blockDepth += 1
		if (word === 'END' && !matchAt(CONTROL_END, sql, end)) {
			draft.blockDepth -= 1
			if (draft.blockDepth === 0) draft.bodyEnd = draft.tokens.length + 1
		}
		return true
	}

	while (index < sql.length) {
		const char = sql[index]
		const next = sql[index + 1]

		const space = matchAt(WHITESPACE, sql, index)
		if (space) {
			draft.text += space
			advance(index + space.length)
			continue
		}

		const isDashComment = char === '-' && next === '-'
		if (isDashComment || (hasBackslashes && char === '#')) {
			const after = sql[index + 2]
			if (isDashComment && hasBackslashes && after !== undefined && !/\s/.test(after)) {
				giveUp()
				break
			}
			const end = sql.indexOf('\n', index)
			advance(end === -1 ? sql.length : end)
			continue
		}

		if (char === '/' && next === '*') {
			const end = sql.indexOf('*/', index + 2)
			const body = sql.slice(index + 2, end)
			if (end === -1 || body.includes('/*') || (hasBackslashes && /^M?!/.test(body))) {
				giveUp()
				break
			}
			draft.text += ' '
			advance(end + 2)
			continue
		}

		const isBracketQuote = hasBrackets && char === '['
		if (char === "'" || char === '"' || char === '`' || isBracketQuote) {
			const previous = sql[index - 1]
			const isEscapeString =
				hasDollarQuotes &&
				char === "'" &&
				(previous === 'e' || previous === 'E') &&
				!/[\p{L}\p{N}_$]/u.test(sql[index - 2] ?? ' ')
			const end = findQuoteEnd(
				sql,
				index,
				isBracketQuote ? ']' : char,
				(hasBackslashes && char !== '`') || isEscapeString
			)
			const isUnsupported = char === '`' && (hasDollarQuotes || isMssql)
			// The backend's SQLite fallback splitter only understands '' and "" quoting.
			const isBackendUnsafe =
				hasBrackets &&
				!isMssql &&
				(char === '`' || isBracketQuote) &&
				/[;'"]/.test(sql.slice(index, end))
			if (end === -1 || isUnsupported || isBackendUnsafe) {
				giveUp()
				break
			}
			addToken(char === "'" ? 'literal' : 'quoted', end)
			continue
		}

		const dollarTag = hasDollarQuotes ? matchAt(DOLLAR_TAG, sql, index) : null
		if (dollarTag) {
			const end = sql.indexOf(dollarTag, index + dollarTag.length)
			if (end === -1) {
				giveUp()
				break
			}
			addToken('literal', end + dollarTag.length)
			continue
		}

		const word = matchAt(WORD, sql, index)
		if (word) {
			const end = index + word.length
			const value = word.toUpperCase()
			const lineStart = sql.lastIndexOf('\n', index) + 1
			const lineEnd = sql.indexOf('\n', index)
			const lineTail = sql.slice(end, lineEnd === -1 ? sql.length : lineEnd)
			const isFirst = draft.tokens.length === 0

			if (
				isMssql &&
				value === 'GO' &&
				!sql.slice(lineStart, index).trim() &&
				/^\s*\d*\s*(?:--.*)?$/.test(lineTail)
			) {
				batch += 1
				closeStatement()
				advance(end + lineTail.length)
				continue
			}
			if (
				(isFirst && hasBackslashes && value === 'DELIMITER') ||
				(isFirst && value === 'BEGIN' && /^\s*NOT\b/i.test(lineTail)) ||
				!trackRoutineBody(value, end)
			) {
				giveUp()
				break
			}
			const isDropIfExists = value === 'IF' && draft.tokens[0]?.value === 'DROP'
			if (isMssql && (BATCH_WORDS.has(value) || value.startsWith('@')) && !isDropIfExists) {
				unsafeBatches.add(batch)
			}
			addToken('word', end, value)
			if (isMssql && isRoutine(draft.tokens)) unsafeBatches.add(batch)
			continue
		}

		const number = matchAt(NUMBER, sql, index)
		if (number) {
			addToken('literal', index + number.length)
			continue
		}

		if (char === ';' && draft.blockDepth === 0) {
			if (depth !== 0) {
				giveUp()
				break
			}
			if (draft.tokens.length > 0) {
				draft.text += char
				draft.endLine = line
			}
			advance(index + 1)
			closeStatement()
			continue
		}

		if (char === ')') depth -= 1
		if (depth < 0) {
			giveUp()
			break
		}
		addToken('symbol', index + 1)
		if (char === '(') depth += 1
	}

	closeStatement(depth === 0 && draft.blockDepth === 0)
	return statements.map((statement, position) => ({
		...statement,
		isReliable: statement.isReliable && !unsafeBatches.has(batches[position])
	}))
}

/**
 * @name findSqlStatementAtLine
 * @description Finds the one complete statement that covers a line, or says why
 * there is none that can safely run on its own.
 *
 * @example
 * findSqlStatementAtLine('DELETE FROM users\nWHERE id = 5;', 1, 'postgres')
 */
export function findSqlStatementAtLine(
	sql: string,
	line: number,
	databaseType?: DatabaseType
): StatementLookup {
	return pickStatementAtLine(readSqlStatements(sql, databaseType), line)
}

/**
 * @name pickStatementAtLine
 * @description Picks the only statement covering a line from a list of statements.
 *
 * @example
 * pickStatementAtLine(readSqlStatements(sql), 3)
 */
export function pickStatementAtLine(
	statements: Pick<SqlStatement, 'text' | 'startLine' | 'endLine' | 'isReliable'>[],
	line: number
): StatementLookup {
	const covering = statements.filter(
		(statement) => statement.startLine <= line && statement.endLine >= line
	)
	if (covering.length === 0) return { status: 'none' }
	if (covering.length > 1) return { status: 'several' }
	const [statement] = covering
	return statement.isReliable ? { status: 'found', text: statement.text } : { status: 'unclear' }
}
