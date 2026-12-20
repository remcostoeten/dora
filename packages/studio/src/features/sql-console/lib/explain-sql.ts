import type { DatabaseType } from '@studio/features/connections/types'
import { UNCLEAR_STATEMENT_MESSAGE } from './run-statement'
import { readSqlStatements, type SqlStatement } from './sql-statements'

type ExplainRequest = { ok: true; sql: string } | { ok: false; message: string }

const EXPLAINABLE = new Set([
	'(',
	'SELECT',
	'VALUES',
	'TABLE',
	'WITH',
	'INSERT',
	'UPDATE',
	'DELETE',
	'REPLACE',
	'MERGE'
])
const READ_VERBS = new Set(['SELECT', 'VALUES', 'TABLE', 'WITH'])
const WRITE_WORDS = new Set([
	'INSERT',
	'UPDATE',
	'DELETE',
	'MERGE',
	'INTO',
	'SHARE',
	'LOCK',
	'CREATE',
	'ALTER',
	'DROP',
	'TRUNCATE',
	'GRANT',
	'REVOKE',
	'CALL',
	'EXEC',
	'EXECUTE',
	'COPY',
	'SET',
	'DO'
])
// Words that may precede "(" in a read. Any other call could be a function that writes.
const SAFE_BEFORE_PAREN = new Set(
	`ALL AND ANY ARRAY AS BETWEEN BY CASE CUBE DISTINCT ELSE EXCEPT EXISTS FILTER FROM GROUP GROUPING
	HAVING ILIKE IN INTERSECT INTERVAL IS JOIN LATERAL LIKE LIMIT MATERIALIZED NOT OFFSET ON OR OVER
	ROLLUP ROW SELECT SETS SOME THEN UNION USING VALUES WHEN WHERE WITHIN
	BIT CHAR DECIMAL FLOAT NUMERIC TIME TIMESTAMP VARCHAR
	ABS AGE ARRAY_AGG AVG CAST CEIL CEILING CHAR_LENGTH COALESCE CONCAT CONCAT_WS COUNT DATE
	DATE_FORMAT DATE_PART DATE_TRUNC DENSE_RANK EXTRACT FIRST_VALUE FLOOR GENERATE_SERIES GREATEST
	GROUP_CONCAT IF IFNULL JSONB_AGG JSONB_BUILD_OBJECT JSON_AGG JSON_BUILD_OBJECT LAG LAST_VALUE LEAD
	LEAST LEFT LENGTH LOWER LTRIM MAX MIN MOD NOW NTILE NULLIF POSITION POWER RANK REPLACE RIGHT ROUND
	ROW_NUMBER RTRIM SQRT STRING_AGG SUBSTR SUBSTRING SUM TO_CHAR TO_DATE TO_TIMESTAMP TRIM UNNEST UPPER`.split(
		/\s+/
	)
)

function isProvablyReadOnly({ tokens }: SqlStatement): boolean {
	if (!READ_VERBS.has(tokens[0].value)) return false
	return tokens.every((token, index) => {
		if (token.kind === 'word' && WRITE_WORDS.has(token.value)) return false
		if (tokens[index + 1]?.value !== '(') return true
		if (token.kind === 'quoted') return false
		if (token.kind !== 'word') return true
		return SAFE_BEFORE_PAREN.has(token.value) && tokens[index - 1]?.value !== '.'
	})
}

/**
 * @name buildExplainSql
 * @description Builds the query that shows a statement's plan without running a
 * write. ANALYZE, which executes the statement, is used only for a single
 * statement that is provably read-only.
 *
 * @example
 * buildExplainSql('DELETE FROM users', 'postgres')
 * // { ok: true, sql: 'EXPLAIN (FORMAT JSON) DELETE FROM users' }
 */
export function buildExplainSql(sql: string, databaseType?: DatabaseType): ExplainRequest {
	if (databaseType === 'mssql') {
		return { ok: false, message: 'Query plans are not available for SQL Server' }
	}

	const statements = readSqlStatements(sql, databaseType)
	if (statements.length === 0) return { ok: false, message: 'There is no statement to explain' }
	if (statements.length > 1) {
		return {
			ok: false,
			message: 'Only one statement can be explained. Leave just that one in the editor.'
		}
	}

	const [statement] = statements
	if (!statement.isReliable) return { ok: false, message: UNCLEAR_STATEMENT_MESSAGE }
	if (!EXPLAINABLE.has(statement.tokens[0].value)) {
		return { ok: false, message: 'This kind of statement has no query plan' }
	}

	const query = statement.text.replace(/\s*;$/, '')
	if (databaseType === 'sqlite' || databaseType === 'libsql' || databaseType === 'd1') {
		return { ok: true, sql: `EXPLAIN QUERY PLAN ${query}` }
	}
	if (databaseType === 'duckdb' || databaseType === 'mariadb') {
		return { ok: true, sql: `EXPLAIN ${query}` }
	}
	const canAnalyze = isProvablyReadOnly(statement)
	if (databaseType === 'postgres') {
		return { ok: true, sql: `EXPLAIN (${canAnalyze ? 'ANALYZE, ' : ''}FORMAT JSON) ${query}` }
	}
	return { ok: true, sql: `EXPLAIN ${canAnalyze ? 'ANALYZE ' : ''}${query}` }
}

/**
 * @name isAnalyzedPlan
 * @description Whether an EXPLAIN query executed its statement, so its timings are measured.
 *
 * @example
 * isAnalyzedPlan('EXPLAIN (FORMAT JSON) SELECT 1') // false
 */
export function isAnalyzedPlan(query: string | undefined): boolean {
	return /^\s*explain\s+(?:analy[sz]e\b|\([^)]*\banaly[sz]e\b)/i.test(query ?? '')
}
