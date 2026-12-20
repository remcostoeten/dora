import { describe, expect, it } from 'vitest'
import type { DatabaseType } from '@studio/features/connections/types'
import { buildExplainSql } from '@studio/features/sql-console/lib/explain-sql'
import { findSqlStatementAtLine } from '@studio/features/sql-console/lib/sql-statements'

type Case = [DatabaseType, string]

const SINGLE: Case[] = [
	['postgres', 'SELECT key, "end", comment, date, type\nFROM settings\nORDER BY key'],
	['postgres', 'WITH a AS (SELECT 1),\nb (id) AS (SELECT 2)\nSELECT * FROM a, b'],
	['postgres', 'WITH gone AS (DELETE FROM a RETURNING *)\nINSERT INTO b\nSELECT * FROM gone'],
	[
		'postgres',
		'INSERT INTO a (id, set)\nVALUES (1, 2)\nON CONFLICT (id)\nDO UPDATE\nSET n = excluded.n\nRETURNING id'
	],
	['postgres', 'INSERT INTO a DEFAULT VALUES\nON CONFLICT DO NOTHING'],
	[
		'postgres',
		'MERGE INTO a USING b ON a.id = b.id\nWHEN MATCHED AND b.gone THEN\nDELETE\nWHEN MATCHED THEN\nUPDATE SET n = b.n\nWHEN NOT MATCHED THEN\nINSERT (id)\nVALUES (b.id)'
	],
	['postgres', 'CREATE TABLE a AS\nSELECT 1\nUNION ALL\nSELECT 2'],
	[
		'postgres',
		'CREATE MATERIALIZED VIEW v AS\nWITH x AS (SELECT 1)\nSELECT * FROM x\nWITH NO DATA'
	],
	['postgres', 'CREATE UNIQUE INDEX CONCURRENTLY i\nON a (key)\nWHERE comment IS NULL'],
	['postgres', 'CREATE TEMP TABLE a (id int)\nON COMMIT\nDELETE ROWS'],
	[
		'postgres',
		'SELECT sum(n) OVER w,\nrow_number() OVER (PARTITION BY key ORDER BY date)\nFROM a\nWINDOW w AS (PARTITION BY type)'
	],
	[
		'postgres',
		'CREATE FUNCTION f() RETURNS trigger\nSET search_path = public\nAS $$\nBEGIN\n  DELETE FROM a;\nEND;\n$$ LANGUAGE plpgsql'
	],
	[
		'postgres',
		'CREATE FUNCTION f() RETURNS void LANGUAGE sql\nBEGIN ATOMIC\n  DELETE FROM a;\n  SELECT CASE WHEN 1 = 1 THEN 1 END;\nEND'
	],
	[
		'postgres',
		'ALTER TABLE a\nALTER COLUMN b\nSET NOT NULL,\nDROP COLUMN c,\nADD FOREIGN KEY (d) REFERENCES e (id)\nON DELETE\nSET NULL'
	],
	['postgres', 'GRANT SELECT,\nINSERT,\nUPDATE ON TABLE a TO b'],
	['postgres', 'CREATE POLICY p ON a\nFOR SELECT\nUSING (true)'],
	['postgres', "COMMENT ON\nTABLE a IS 'DROP TABLE a;'"],
	['postgres', 'SELECT * FROM a\nORDER BY id\nOFFSET 5 ROWS\nFETCH NEXT 5 ROWS ONLY\nFOR UPDATE'],
	['postgres', 'SELECT * FROM a\nJOIN comment ON comment.a_id = a.id'],
	['postgres', 'EXPLAIN ANALYZE\nSELECT 1'],
	['postgres', 'EXPLAIN (ANALYZE, BUFFERS)\nDELETE FROM a'],
	['postgres', '(SELECT 1)\nUNION\n(SELECT 2)'],
	['postgres', "INSERT INTO a (id)\n(SELECT id FROM b WHERE note = 'x')"],
	['mysql', 'EXPLAIN ANALYZE\nSELECT 1'],
	['mysql', 'SHOW CREATE TABLE users'],
	['mysql', 'INSERT INTO a (id, n)\nVALUES (1, 2)\nON DUPLICATE KEY\nUPDATE n = VALUES(n)'],
	['mysql', 'REPLACE INTO a\nSELECT * FROM b'],
	['mysql', "CREATE TABLE a (id int)\nENGINE=InnoDB\nCOMMENT='x'"],
	[
		'mysql',
		'SELECT key_name, end, comment\nFROM a USE INDEX (i)\nWHERE end > 1\nLOCK IN SHARE MODE'
	],
	['mysql', 'UPDATE a\nSET end = 1, comment = NULL\nWHERE date = 2'],
	['mysql', 'ALTER TABLE a\nADD COLUMN end datetime,\nDROP INDEX b'],
	['sqlite', 'UPDATE ev\nSET end = CASE WHEN end > 1 THEN 1 ELSE end END\nWHERE key = 1'],
	['sqlite', 'INSERT INTO a (id)\nVALUES (1)\nON CONFLICT (id)\nDO UPDATE\nSET n = 1'],
	['sqlite', 'EXPLAIN QUERY PLAN\nSELECT 1'],
	['sqlite', 'PRAGMA foreign_keys = ON'],
	['sqlite', 'DROP TABLE\nIF EXISTS a'],
	['mssql', 'INSERT INTO t\nEXEC sp'],
	['mssql', 'SET NOCOUNT ON'],
	['mssql', 'EXEC sp_a'],
	[
		'mssql',
		'MERGE a USING b ON a.id = b.id\nWHEN NOT MATCHED BY SOURCE THEN\nDELETE\nOUTPUT deleted.id'
	],
	['mssql', 'SELECT *\nFROM a\nWITH (NOLOCK)\nORDER BY [key]\nDESC'],
	['duckdb', 'FROM t\nSELECT x'],
	['duckdb', 'DESCRIBE\nSELECT 1'],
	['duckdb', 'SUMMARIZE\nSELECT 1'],
	['duckdb', "SELECT a IS DISTINCT FROM b\nFROM 'x.csv'\nUNION BY NAME\nFROM c"],
	['duckdb', "CREATE OR REPLACE TABLE a AS\nFROM 'x.parquet'"]
]

const UNSEPARATED: Case[] = [
	['postgres', "SELECT * FROM settings ORDER BY key\nDELETE FROM settings WHERE key = 'x'"],
	['mysql', "SELECT * FROM settings ORDER BY key\nDELETE FROM settings WHERE key = 'x'"],
	['sqlite', "SELECT * FROM settings ORDER BY key\nDELETE FROM settings WHERE key = 'x'"],
	['sqlite', 'SELECT * FROM a ORDER BY end\nDELETE FROM a'],
	['sqlite', 'SELECT * FROM a ORDER BY offset\nDROP TABLE a'],
	['postgres', 'SELECT 1 AS where\nDELETE FROM a'],
	['postgres', "SELECT * FROM a WHERE id = 1\nCOMMENT ON TABLE a IS 'x'"],
	['postgres', 'SELECT * FROM a WHERE id = $1\nDELETE FROM a'],
	['mysql', 'SELECT * FROM a WHERE id = ?\nDELETE FROM a'],
	['postgres', 'DROP INDEX a\nDROP INDEX b'],
	['postgres', 'TRUNCATE a\nTRUNCATE b'],
	['postgres', 'BEGIN\nDELETE FROM a'],
	['postgres', 'SET x = on\nDELETE FROM a'],
	['postgres', 'VACUUM a\nREINDEX TABLE a'],
	['postgres', 'SELECT 1\nCALL wipe()'],
	['postgres', 'SELECT 1 FROM a\nREFRESH MATERIALIZED VIEW b'],
	['postgres', 'SELECT 1\nEND'],
	['postgres', 'INSERT INTO a VALUES (1)\nDO $$ BEGIN DELETE FROM b; END $$'],
	['postgres', 'INSERT INTO a VALUES (1)\nUPDATE b SET n = 1'],
	['postgres', 'INSERT INTO a VALUES (1)\nSELECT wipe()'],
	['postgres', 'UPDATE a SET n = 1\nSET role = admin'],
	['postgres', 'DELETE FROM a WHERE id = 1\n(SELECT wipe())'],
	['postgres', 'EXPLAIN SELECT 1\nDELETE FROM a'],
	['postgres', 'CREATE TABLE a (id int)\nALTER TABLE a ADD b int'],
	['postgres', 'ALTER TABLE a ADD b int\nDROP TABLE c'],
	['postgres', 'ALTER TABLE a DROP b\nALTER SEQUENCE s RESTART'],
	['postgres', 'GRANT SELECT ON a TO b\nDELETE FROM a'],
	['postgres', 'CREATE TRIGGER t AFTER DELETE ON a\nEXECUTE FUNCTION f()\nDELETE FROM a'],
	['postgres', 'WITH x AS (SELECT 1)\nSELECT * FROM x\nWITH y AS (SELECT 2)\nDELETE FROM a'],
	['mysql', 'EXPLAIN users\nDELETE FROM users'],
	['mysql', 'SHOW CREATE TABLE a\nDROP TABLE a'],
	['mysql', 'SELECT * FROM a\nPURGE BINARY LOGS TO 1'],
	['mssql', 'SET NOCOUNT ON\nDELETE FROM users\nWHERE id = 1'],
	['mssql', 'EXEC sp_a\nEXEC sp_b'],
	['mssql', 'TRUNCATE TABLE a\nEXEC sp_b'],
	['mssql', 'INSERT INTO t EXEC sp\nDELETE FROM t'],
	['mssql', 'UPDATE STATISTICS a\nSET NOCOUNT ON'],
	['mssql', 'ALTER DATABASE d SET READ_COMMITTED_SNAPSHOT ON\nDELETE FROM a'],
	['mssql', 'DROP TABLE a\nIF EXISTS (SELECT 1) DELETE FROM b'],
	['mssql', "SELECT 1\nBACKUP DATABASE a TO DISK = 'x'"],
	['duckdb', 'SELECT 1 FROM a\nFROM b'],
	['duckdb', 'DESCRIBE\nDELETE FROM a'],
	['duckdb', 'SELECT a,\nWITH x AS (SELECT 1) DELETE FROM b'],
	['duckdb', "SELECT 1\nEXPORT DATABASE 'x'"]
]

const BODIES: Case[] = [
	[
		'mysql',
		'CREATE TRIGGER t BEFORE UPDATE ON ev FOR EACH ROW BEGIN\nSET NEW.end = NOW();\nDELETE FROM locks;\nEND;'
	],
	[
		'sqlite',
		'CREATE TRIGGER t AFTER UPDATE ON ev BEGIN\nUPDATE ev SET end = 1 WHERE id = NEW.end;\nDELETE FROM log;\nEND;'
	],
	[
		'sqlite',
		'CREATE TRIGGER t AFTER UPDATE ON ev WHEN NEW.end > 1 BEGIN\nUPDATE ev SET n = CASE WHEN end > 1 THEN end END;\nDELETE FROM log;\nEND;'
	],
	[
		'mysql',
		'CREATE TRIGGER t AFTER INSERT ON a FOR EACH ROW\nINSERT INTO log (a_id) VALUES (NEW.id);'
	],
	['mysql', 'CREATE TRIGGER t BEFORE INSERT ON a FOR EACH ROW\nSET NEW.n = IF(NEW.n > 1, 1, 0);'],
	[
		'mysql',
		'CREATE PROCEDURE p()\nBEGIN\nIF @a THEN\nDELETE FROM a;\nEND IF;\nBEGIN\nDELETE FROM b;\nEND;\nCASE @a WHEN 1 THEN\nDELETE FROM c;\nEND CASE;\nDELETE FROM d;\nEND;'
	],
	[
		'mysql',
		'CREATE EVENT e ON SCHEDULE EVERY 1 DAY DO\nBEGIN\nDELETE FROM a;\nDELETE FROM b;\nEND;'
	]
]

const UNCLEAR_BODIES: Case[] = [
	[
		'mysql',
		'CREATE TRIGGER t AFTER INSERT ON a FOR EACH ROW\nIF (NEW.n > 1) THEN\nDELETE FROM b;\nDELETE FROM c;\nEND IF;'
	],
	[
		'mysql',
		'CREATE TRIGGER t AFTER INSERT ON a FOR EACH ROW\nIF NOT EXISTS (SELECT 1) THEN\nDELETE FROM b;\nEND IF;'
	],
	['mariadb', 'CREATE PROCEDURE p AS\nx INT;\nBEGIN\nDELETE FROM a;\nEND;'],
	['mariadb', 'CREATE PACKAGE BODY p AS\nPROCEDURE q AS BEGIN\nDELETE FROM a;\nEND;\nEND;'],
	['mssql', 'CREATE PROCEDURE p AS\nDELETE FROM a;\nDELETE FROM b;']
]

function lookup(type: DatabaseType, sql: string) {
	return sql.split('\n').map((_, index) => {
		const found = findSqlStatementAtLine(sql, index + 1, type)
		return found.status === 'found' ? found.text : found.status
	})
}

describe('statement boundaries', () => {
	it.each(SINGLE)('%s runs one statement whole: %s', (type, sql) => {
		for (const found of lookup(type, sql)) expect(found).toBe(sql)
	})

	it.each(BODIES)('%s runs a routine whole from any line: %s', (type, sql) => {
		for (const found of lookup(type, sql)) expect(found).toBe(sql)
	})

	it.each(SINGLE)('%s refuses a write right after: %s', (type, sql) => {
		for (const write of ['DELETE FROM z', 'UPDATE z SET n = 1', 'DROP TABLE z']) {
			expect(findSqlStatementAtLine(`${sql}\n${write}`, 1, type).status).toBe('unclear')
			expect(buildExplainSql(`${sql}\n${write}`, type).ok).toBe(false)
		}
	})

	it.each([...UNSEPARATED, ...UNCLEAR_BODIES])('%s refuses every line of: %s', (type, sql) => {
		for (const found of lookup(type, sql)) expect(found).toBe('unclear')
	})

	it.each(UNSEPARATED)('%s has no query plan for: %s', (type, sql) => {
		expect(buildExplainSql(sql, type).ok).toBe(false)
	})

	it('refuses a statement cut off by a GO batch', () => {
		expect(lookup('mssql', 'DELETE FROM a WHERE id IN (1\nGO')[0]).toBe('unclear')
	})

	it('does not join a Postgres function with the transaction after it', () => {
		const sql =
			'CREATE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql\nBEGIN;\nDELETE FROM a;\nEND;'
		expect(lookup('postgres', sql)).toEqual(['unclear', 'unclear', 'DELETE FROM a;', 'END;'])
	})
})
