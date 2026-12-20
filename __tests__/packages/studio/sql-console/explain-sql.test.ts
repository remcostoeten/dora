import { describe, expect, it } from 'vitest'
import { buildExplainSql, isAnalyzedPlan } from '@studio/features/sql-console/lib/explain-sql'
import type { DatabaseType } from '@studio/features/connections/types'

function explain(sql: string, type: DatabaseType = 'postgres') {
	const result = buildExplainSql(sql, type)
	return result.ok ? result.sql : null
}

describe('buildExplainSql', () => {
	it.each([
		'SELECT * FROM users WHERE id = 1;',
		'VALUES (1), (2)',
		'TABLE users',
		"WITH x AS (SELECT count(*) FROM a) SELECT * FROM x WHERE note = 'delete me'"
	])('analyzes a plain read: %s', (sql) => {
		expect(explain(sql)).toBe(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql.replace(/;$/, '')}`)
	})

	it.each([
		'DELETE FROM users',
		'UPDATE users SET a = 1',
		'INSERT INTO users SELECT * FROM b',
		'WITH x AS (DELETE FROM a RETURNING *) SELECT * FROM x',
		'SELECT * INTO copy FROM users',
		'SELECT * FROM users FOR UPDATE',
		'SELECT * FROM users FOR SHARE',
		"SELECT nextval('seq')",
		'SELECT audit.count(id) FROM users',
		'SELECT "remove_all"()'
	])('only estimates anything that could write: %s', (sql) => {
		expect(explain(sql)).toBe(`EXPLAIN (FORMAT JSON) ${sql}`)
		expect(explain(sql, 'mysql')).toBe(`EXPLAIN ${sql}`)
	})

	it.each([
		'SELECT 1; DELETE FROM users',
		'SELECT 1\nDELETE FROM users',
		'SELECT 1 FROM a DROP TABLE users',
		"SELECT 'open; DELETE FROM users",
		'EXPLAIN ANALYZE DELETE FROM users',
		'DROP TABLE users',
		''
	])('refuses anything but one explainable statement: %s', (sql) => {
		expect(buildExplainSql(sql, 'postgres').ok).toBe(false)
	})

	it('drops comments so a semicolon in one cannot split the query', () => {
		expect(explain('SELECT 1 /* ; DELETE FROM users; */ FROM a', 'sqlite')).toBe(
			'EXPLAIN QUERY PLAN SELECT 1   FROM a'
		)
	})

	it('refuses SQL Server, where EXPLAIN is not a keyword and the statement would run', () => {
		expect(buildExplainSql('DELETE FROM users', 'mssql').ok).toBe(false)
	})
})

describe('isAnalyzedPlan', () => {
	it('tells measured plans from estimated ones', () => {
		expect(isAnalyzedPlan('EXPLAIN (ANALYZE, FORMAT JSON) SELECT 1')).toBe(true)
		expect(isAnalyzedPlan('explain analyze select 1')).toBe(true)
		expect(isAnalyzedPlan('EXPLAIN (FORMAT JSON) SELECT analyze FROM a')).toBe(false)
		expect(isAnalyzedPlan('EXPLAIN QUERY PLAN SELECT 1')).toBe(false)
	})
})
