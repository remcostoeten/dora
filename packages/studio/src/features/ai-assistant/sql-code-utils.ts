export function splitSqlStatements(sql: string): string[] {
	const statements: string[] = []
	let current = ''
	let quote: '"' | "'" | '`' | null = null
	let lineComment = false
	let blockComment = false

	for (let i = 0; i < sql.length; i += 1) {
		const char = sql[i]
		const next = sql[i + 1]

		if (lineComment) {
			current += char
			if (char === '\n') lineComment = false
			continue
		}

		if (blockComment) {
			current += char
			if (char === '*' && next === '/') {
				current += next
				i += 1
				blockComment = false
			}
			continue
		}

		if (quote) {
			current += char
			if (char === quote) {
				if (next === quote) {
					current += next
					i += 1
				} else {
					quote = null
				}
			}
			continue
		}

		if (char === '-' && next === '-') {
			current += char + next
			i += 1
			lineComment = true
			continue
		}

		if (char === '/' && next === '*') {
			current += char + next
			i += 1
			blockComment = true
			continue
		}

		if (char === '"' || char === "'" || char === '`') {
			current += char
			quote = char
			continue
		}

		if (char === ';') {
			const statement = current.trim()
			if (statement) statements.push(statement)
			current = ''
			continue
		}

		current += char
	}

	const tail = current.trim()
	if (tail) statements.push(tail)
	return statements
}

export function getSqlStatementKind(sql: string): string {
	const firstStatement = splitSqlStatements(sql)[0] ?? sql
	const withoutComments = firstStatement
		.replace(/^\s*--.*$/gm, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.trim()
	const match = withoutComments.match(/^[a-z_]+/i)
	return match ? match[0].toUpperCase() : 'SQL'
}

export function buildDryRunSql(sql: string): string {
	const statements = splitSqlStatements(sql)
	if (statements.length === 0) return ''

	return statements
		.map(function (statement) {
			const kind = getSqlStatementKind(statement)
			if (kind === 'EXPLAIN') return statement
			return `EXPLAIN ${statement}`
		})
		.join(';\n')
}
