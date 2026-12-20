import { describe, expect, it } from 'vitest'
import {
	findSqlStatementAtLine,
	readSqlStatements
} from '@studio/features/sql-console/lib/sql-statements'
import type { DatabaseType } from '@studio/features/connections/types'

function at(sql: string, line: number, type: DatabaseType = 'postgres') {
	const lookup = findSqlStatementAtLine(sql, line, type)
	return lookup.status === 'found' ? lookup.text : lookup.status
}

describe('findSqlStatementAtLine', () => {
	it('returns a multi-line DELETE with its WHERE from any of its lines', () => {
		const sql = 'SELECT 1;\nDELETE FROM users\nWHERE id = 5;\nSELECT 2;'
		expect(at(sql, 2)).toBe('DELETE FROM users\nWHERE id = 5;')
		expect(at(sql, 3)).toBe('DELETE FROM users\nWHERE id = 5;')
		expect(at(sql, 4)).toBe('SELECT 2;')
	})

	it('ignores semicolons in strings, quoted identifiers and comments', () => {
		const sql = `DELETE FROM "a;b" -- one; two\n/* three; */ WHERE x = 'it''s;'\nAND y = 1`
		expect(readSqlStatements(sql, 'postgres')).toHaveLength(1)
		expect(at(sql, 1)).toContain('AND y = 1')
	})

	it('keeps Postgres dollar-quoted bodies whole', () => {
		const sql =
			'CREATE FUNCTION f() RETURNS void AS $fn$\nBEGIN\n  DELETE FROM a;\nEND;\n$fn$ LANGUAGE plpgsql;\nSELECT 1'
		expect(at(sql, 3)).toContain('LANGUAGE plpgsql;')
		expect(at(sql, 6)).toBe('SELECT 1')
	})

	it('reads backslashes the way the database does', () => {
		const sql = "SELECT 'a\\';\nDELETE FROM b;\nSELECT 'c'"
		expect(at(sql, 2, 'postgres')).toBe('DELETE FROM b;')
		expect(at(sql, 2, 'mysql')).toBe('unclear')
		expect(at("SELECT E'a\\';'\n, 1", 2, 'postgres')).toBe("SELECT E'a\\';'\n, 1")
	})

	it('never returns a statement from inside a trigger body', () => {
		const sql =
			'CREATE TRIGGER t AFTER INSERT ON a BEGIN\n  UPDATE b SET n = CASE WHEN n > 1 THEN 1 ELSE 2 END;\n  DELETE FROM c;\nEND;\nSELECT 1;'
		expect(at(sql, 3, 'sqlite')).toMatch(/^CREATE TRIGGER[\s\S]*END;$/)
		expect(at(sql, 5, 'sqlite')).toBe('SELECT 1;')
	})

	it('refuses when the end of the statement is uncertain', () => {
		expect(at("DELETE FROM a WHERE b = 'x\nAND c = 1", 1)).toBe('unclear')
		expect(at('DELETE FROM a\nWHERE b IN (1, 2', 1)).toBe('unclear')
		expect(at('DELETE FROM a /* open\nWHERE b = 1', 1)).toBe('unclear')
		expect(at('DELIMITER //\nDELETE FROM a;\n//', 2, 'mysql')).toBe('unclear')
		expect(at('IF @x = 1\nBEGIN\nDELETE FROM a;\nEND', 3, 'mssql')).toBe('unclear')
	})

	it('refuses two statements that are not separated by a semicolon', () => {
		expect(at('DELETE FROM a WHERE id = 1\nDELETE FROM b', 1)).toBe('unclear')
		expect(at('SELECT * FROM a\nDROP TABLE b', 1)).toBe('unclear')
		expect(at('CREATE TABLE a (id int)\nINSERT INTO a VALUES (1)', 1)).toBe('unclear')
	})

	it('refuses a line shared by several statements', () => {
		expect(at('DELETE FROM a; DELETE FROM b;', 1)).toBe('several')
		expect(at('SELECT 1; -- done', 1)).toBe('SELECT 1;')
		expect(at('-- nothing here', 1)).toBe('none')
	})

	it.each<[DatabaseType, string]>([
		['postgres', 'WITH x AS (SELECT 1)\nDELETE FROM a WHERE id IN (SELECT * FROM x)'],
		['postgres', 'INSERT INTO a (id)\nSELECT id FROM b\nON CONFLICT (id) DO UPDATE\nSET n = 1'],
		['postgres', 'SELECT * FROM a\nUNION ALL\nSELECT * FROM b\nFOR UPDATE'],
		['postgres', 'EXPLAIN (ANALYZE)\nWITH x AS (SELECT 1)\nSELECT * FROM x'],
		['postgres', 'ALTER TABLE a\nADD FOREIGN KEY (b) REFERENCES c (id)\nON DELETE CASCADE'],
		[
			'postgres',
			'CREATE TRIGGER t\nAFTER INSERT OR UPDATE ON a\nFOR EACH ROW EXECUTE FUNCTION f()'
		],
		['postgres', 'MERGE INTO a USING b ON a.id = b.id\nWHEN MATCHED THEN\nUPDATE SET n = 1'],
		['postgres', 'CREATE VIEW v\nAS\nSELECT 1'],
		['mysql', 'INSERT INTO a\nSET n = 1\nON DUPLICATE KEY UPDATE n = 2'],
		['mssql', 'UPDATE [a;b]\nSET n = 1\nWHERE id = 2'],
		['sqlite', 'INSERT OR REPLACE INTO a\nVALUES (1)']
	])('accepts one statement over several lines: %s %s', (type, sql) => {
		expect(at(sql, 1, type)).toBe(sql)
	})
})
