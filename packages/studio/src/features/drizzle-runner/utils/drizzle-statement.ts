import type { StatementLookup } from '@studio/features/sql-console/lib/run-statement'
import { pickStatementAtLine } from '@studio/features/sql-console/lib/sql-statements'

type Statement = {
	text: string
	startLine: number
	endLine: number
	isReliable: boolean
}

const OPENS = new Set('([{')
const CLOSES = new Set(')]}')
// Characters that keep an expression open across a line break.
const CONTINUES_AFTER = new Set('.,([{=<>+-*/%&|^!?:~')
const CONTINUES_BEFORE = new Set('.,)]}([`?:=<>+-*/%&|^')
const CONTINUING_WORD = /(?:^|[^\w$.])(?:await|return|new|typeof|void|const|let|var|in|of|as)$/
const REGEX_MAY_FOLLOW = new Set('(,=:[!&|?{};')

function skipString(source: string, start: number): number {
	for (let index = start + 1; index < source.length; index += 1) {
		if (source[index] === '\\') index += 1
		else if (source[index] === source[start]) return index + 1
		else if (source[index] === '\n') return -1
	}
	return -1
}

function skipComment(source: string, start: number): number {
	if (source.startsWith('//', start)) {
		const end = source.indexOf('\n', start)
		return end === -1 ? source.length : end
	}
	const end = source.indexOf('*/', start + 2)
	return end === -1 ? -1 : end + 2
}

function isCommentStart(source: string, index: number): boolean {
	return source.startsWith('//', index) || source.startsWith('/*', index)
}

function skipTemplate(source: string, start: number): number {
	let index = start + 1
	while (index < source.length) {
		if (source[index] === '\\') {
			index += 2
		} else if (source[index] === '`') {
			return index + 1
		} else if (source.startsWith('${', index)) {
			index = skipInterpolation(source, index + 2)
			if (index === -1) return -1
		} else {
			index += 1
		}
	}
	return -1
}

function skipInterpolation(source: string, start: number): number {
	let depth = 1
	let index = start
	while (index < source.length) {
		const char = source[index]
		if (char === "'" || char === '"') index = skipString(source, index)
		else if (char === '`') index = skipTemplate(source, index)
		else if (isCommentStart(source, index)) index = skipComment(source, index)
		else {
			if (char === '{') depth += 1
			if (char === '}') depth -= 1
			index += 1
			if (depth === 0) return index
		}
		if (index === -1) return -1
	}
	return -1
}

function nextCodeChar(source: string, start: number): string | undefined {
	let index = start
	while (index < source.length) {
		if (/\s/.test(source[index])) index += 1
		else if (isCommentStart(source, index)) {
			index = skipComment(source, index)
			if (index === -1) return undefined
		} else return source[index]
	}
	return undefined
}

function lineOf(source: string, index: number): number {
	return source.slice(0, index).split('\n').length
}

function readDrizzleStatements(source: string): Statement[] {
	const statements: Statement[] = []
	let start = -1
	let end = 0
	let depth = 0
	let index = 0

	function close(isReliable: boolean): void {
		if (start !== -1) {
			statements.push({
				text: source.slice(start, end),
				startLine: lineOf(source, start),
				endLine: lineOf(source, end - 1),
				isReliable
			})
		}
		start = -1
		depth = 0
	}

	function giveUp(): void {
		if (start === -1) start = index
		end = source.length
		close(false)
	}

	while (index < source.length) {
		const char = source[index]

		if (char === '\n' && depth === 0 && start !== -1) {
			const following = nextCodeChar(source, index)
			const isOpen =
				CONTINUES_AFTER.has(source[end - 1]) ||
				CONTINUING_WORD.test(source.slice(start, end)) ||
				(following !== undefined && CONTINUES_BEFORE.has(following))
			if (!isOpen) close(true)
		}
		if (/\s/.test(char)) {
			index += 1
			continue
		}

		let tokenEnd = index + 1
		if (isCommentStart(source, index)) {
			tokenEnd = skipComment(source, index)
			if (tokenEnd !== -1) {
				index = tokenEnd
				continue
			}
		} else if (char === "'" || char === '"') {
			tokenEnd = skipString(source, index)
		} else if (char === '`') {
			tokenEnd = skipTemplate(source, index)
		} else if (char === '/' && (start === -1 || REGEX_MAY_FOLLOW.has(source[end - 1]))) {
			tokenEnd = -1
		}
		if (tokenEnd === -1 || (CLOSES.has(char) && depth === 0)) {
			giveUp()
			return statements
		}

		if (start === -1 && char !== ';') start = index
		if (OPENS.has(char)) depth += 1
		if (CLOSES.has(char)) depth -= 1
		if (start !== -1) end = tokenEnd
		index = tokenEnd
		if (char === ';' && depth === 0) close(true)
	}

	close(depth === 0)
	return statements
}

/**
 * @name findDrizzleStatementAtLine
 * @description Finds the complete Drizzle expression that covers a line, so a
 * chain written over several lines runs as a whole.
 *
 * @example
 * findDrizzleStatementAtLine('db.delete(users)\n  .where(eq(users.id, 5))', 1)
 */
export function findDrizzleStatementAtLine(source: string, line: number): StatementLookup {
	return pickStatementAtLine(readDrizzleStatements(source), line)
}
