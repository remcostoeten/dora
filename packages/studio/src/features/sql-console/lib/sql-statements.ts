import type { DatabaseType } from '@studio/features/connections/types'
import type { StatementLookup } from './run-statement'
import {
	findObjectKind,
	hasSecondStatement,
	isOperandPosition,
	type SqlToken
} from './second-statement'

type TokenKind = SqlToken['kind']
type Block = 'BEGIN' | 'CASE'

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
	blocks: Block[]
	bodyStart: number | null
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
const CONTROL_START = /^(?:IF|WHILE|LOOP|REPEAT|CASE|FOR)$/
const BATCH_WORDS = new Set(['DECLARE', 'BEGIN', 'IF', 'WHILE', 'GOTO', 'TRY'])

const BLOCK_OPENERS = new Set([
	';',
	':',
	'BEGIN',
	'THEN',
	'ELSE',
	'DO',
	'LOOP',
	'REPEAT',
	'AS',
	'IS'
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
		blocks: [],
		bodyStart: null,
		bodyEnd: null,
		batch
	}
}

function isRoutine(tokens: SqlToken[]): boolean {
	const first = tokens[0]?.value
	if (first !== 'CREATE' && first !== 'ALTER') return false
	return ROUTINE_KINDS.has(tokens[findObjectKind(tokens)]?.value ?? '')
}

function finishDraft(draft: Draft, isReliable: boolean, type: DatabaseType): SqlStatement {
	const { tokens, bodyStart, bodyEnd } = draft
	const isBodyLast = bodyStart === null || bodyEnd === tokens.length
	const isSingle =
		isBodyLast && !hasSecondStatement(tokens.slice(0, bodyStart ?? undefined), type)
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
		draft.tokens.push({ kind, value, depth, isLineStart: line > draft.endLine })
		draft.text += sql.slice(index, end)
		advance(end)
		draft.endLine = line
	}

	function closeStatement(isReliable = true): void {
		if (draft.tokens.length > 0) {
			statements.push(finishDraft(draft, isReliable, type))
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
		const { blocks, tokens } = draft
		const position = tokens.length
		const previous = tokens[position - 1].value
		const isName = previous === '.' || (previous !== ':' && isOperandPosition(tokens, position))
		const isAssigned = /^\s*[=,]/.test(sql.slice(end))

		if (blocks.length === 0) {
			if (word === 'BEGIN' && depth === 0 && (!isName || previous === 'AS')) {
				const isAtomic = /^\s+ATOMIC\b/i.test(sql.slice(end))
				if (hasDollarQuotes && !isAtomic) return true
				if (draft.bodyStart !== null) return false
				draft.bodyStart = position
				blocks.push('BEGIN')
			}
			if (!hasBackslashes || depth !== 0) return true
			const isIfExists = word === 'IF' && position - 1 === findObjectKind(tokens)
			const isForEachRow = word === 'FOR' && /^\s+EACH\b/i.test(sql.slice(end))
			const opensControl = CONTROL_START.test(word) && !isIfExists && !isForEachRow
			const hasDeclarations =
				(previous === 'AS' || previous === 'IS') && !/^(?:BEGIN|NULL|NOT)$/.test(word)
			return !(opensControl && !isName) && !hasDeclarations
		}

		const opensBlock = BLOCK_OPENERS.has(previous) || previous === 'ATOMIC'
		if (word === 'BEGIN') {
			if (opensBlock) blocks.push('BEGIN')
			return opensBlock || isName || isAssigned
		}
		if (word === 'CASE' && previous !== 'END' && previous !== '.') blocks.push('CASE')
		if (word !== 'END' || matchAt(CONTROL_END, sql, end)) return true

		const isStatementEnd = previous === ';' || previous === 'BEGIN' || previous === 'ATOMIC'
		if (!isStatementEnd && (isName || isAssigned)) return true
		if (!isStatementEnd && blocks.at(-1) === 'BEGIN') return false
		blocks.pop()
		if (blocks.length === 0) draft.bodyEnd = position + 1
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
			const isLineStart = !sql.slice(lineStart, index).trim()
			const isPackage =
				value === 'PACKAGE' &&
				draft.tokens[0]?.value === 'CREATE' &&
				findObjectKind(draft.tokens) === -1

			if (isMssql && value === 'GO' && isLineStart && /^\s*\d*\s*(?:--.*)?$/.test(lineTail)) {
				batch += 1
				closeStatement(depth === 0 && draft.blocks.length === 0)
				advance(end + lineTail.length)
				continue
			}
			if (
				(isLineStart && hasBackslashes && value === 'DELIMITER') ||
				(isFirst && value === 'BEGIN' && /^\s*NOT\b/i.test(sql.slice(end))) ||
				(isPackage && hasBackslashes) ||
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

		if (char === ';' && draft.blocks.length === 0) {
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

	closeStatement(depth === 0 && draft.blocks.length === 0)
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
