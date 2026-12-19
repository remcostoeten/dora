import { describe, expect, it } from 'vitest'
import {
	buildDropColumnSql,
	buildRenameTableSql,
	getColumnSqlIdentifier,
	getTableRefParts,
	getTableSqlIdentifier
} from '@studio/shared/utils/table-ref'

describe('getTableSqlIdentifier', function () {
	it('keeps schema qualification for postgres by default', function () {
		expect(getTableSqlIdentifier('public.user')).toBe('"public"."user"')
	})

	it('drops schema qualification for sqlite', function () {
		expect(getTableSqlIdentifier('public.user', 'sqlite')).toBe('"user"')
	})

	it('drops schema qualification for libsql', function () {
		expect(getTableSqlIdentifier('public.user', 'libsql')).toBe('"user"')
	})

	it('keeps schema qualification for cockroach', function () {
		expect(getTableSqlIdentifier('public.user', 'cockroach')).toBe('"public"."user"')
	})

	it('uses mysql backticks with schema', function () {
		expect(getTableSqlIdentifier('public.user', 'mysql')).toBe('`public`.`user`')
	})

	it('uses mysql backticks for mariadb', function () {
		expect(getTableSqlIdentifier('public.user', 'mariadb')).toBe('`public`.`user`')
	})

	it('preserves quoted schema and table names for postgres', function () {
		expect(getTableSqlIdentifier('"weird.schema"."Table Name"', 'postgres')).toBe(
			'"weird.schema"."Table Name"'
		)
	})

	it('keeps simple identifiers quoted', function () {
		expect(getTableSqlIdentifier('users')).toBe('"users"')
	})

	it('doubles embedded double quotes', function () {
		expect(getTableSqlIdentifier({ name: 'we"ird' }, 'postgres')).toBe('"we""ird"')
	})

	it('doubles embedded backticks for mysql', function () {
		expect(getTableSqlIdentifier({ name: 'we`ird' }, 'mysql')).toBe('`we``ird`')
	})

	it('round-trips a pre-quoted mysql reference', function () {
		expect(getTableSqlIdentifier('`db`.`tbl`', 'mysql')).toBe('`db`.`tbl`')
	})

	it('splits on the separator outside quotes, not the first dot', function () {
		expect(getTableRefParts('"weird.schema"."Table Name"')).toEqual({
			schemaName: '"weird.schema"',
			tableName: '"Table Name"'
		})
	})

	it('treats an unquoted dotted name as schema-qualified', function () {
		expect(getTableRefParts('public.user')).toEqual({
			schemaName: 'public',
			tableName: 'user'
		})
	})

	it('drops the schema part for sqlite even when quoted', function () {
		expect(getTableSqlIdentifier('"weird.schema"."Table Name"', 'sqlite')).toBe('"Table Name"')
	})
})

describe('getColumnSqlIdentifier', function () {
	it('quotes with double quotes by default', function () {
		expect(getColumnSqlIdentifier('email')).toBe('"email"')
	})

	it('quotes with double quotes for postgres', function () {
		expect(getColumnSqlIdentifier('email', 'postgres')).toBe('"email"')
	})

	it('uses backticks for mysql', function () {
		expect(getColumnSqlIdentifier('email', 'mysql')).toBe('`email`')
	})

	it('uses backticks for mariadb', function () {
		expect(getColumnSqlIdentifier('email', 'mariadb')).toBe('`email`')
	})

	it('passes through an already backtick-quoted identifier for mysql', function () {
		expect(getColumnSqlIdentifier('`Weird Name`', 'mysql')).toBe('`Weird Name`')
	})

	it('doubles embedded double quotes', function () {
		expect(getColumnSqlIdentifier('a"b')).toBe('"a""b"')
	})

	it('doubles embedded backticks for mysql', function () {
		expect(getColumnSqlIdentifier('a`b', 'mysql')).toBe('`a``b`')
	})

	it('passes through an already-quoted column', function () {
		expect(getColumnSqlIdentifier('"a b"')).toBe('"a b"')
	})
})

describe('buildDropColumnSql', function () {
	it('builds a schema-qualified postgres statement', function () {
		expect(buildDropColumnSql('public.users', 'email', 'postgres')).toBe(
			'ALTER TABLE "public"."users" DROP COLUMN "email"'
		)
	})

	it('builds a cockroach statement with schema qualification', function () {
		expect(buildDropColumnSql('public.users', 'email', 'cockroach')).toBe(
			'ALTER TABLE "public"."users" DROP COLUMN "email"'
		)
	})

	it('uses backticks for mysql', function () {
		expect(buildDropColumnSql('app.users', 'email', 'mysql')).toBe(
			'ALTER TABLE `app`.`users` DROP COLUMN `email`'
		)
	})

	it('uses backticks for mariadb', function () {
		expect(buildDropColumnSql('app.users', 'email', 'mariadb')).toBe(
			'ALTER TABLE `app`.`users` DROP COLUMN `email`'
		)
	})

	it('drops schema qualification for sqlite (native DROP COLUMN, 3.35+)', function () {
		expect(buildDropColumnSql('public.users', 'email', 'sqlite')).toBe(
			'ALTER TABLE "users" DROP COLUMN "email"'
		)
	})

	it('drops schema qualification for libsql', function () {
		expect(buildDropColumnSql('public.users', 'email', 'libsql')).toBe(
			'ALTER TABLE "users" DROP COLUMN "email"'
		)
	})

	it('handles a bare table name with no dialect', function () {
		expect(buildDropColumnSql('users', 'email')).toBe('ALTER TABLE "users" DROP COLUMN "email"')
	})

	it('quotes both parts of a dotted quoted table and an awkward column', function () {
		expect(buildDropColumnSql('"weird.schema"."Table Name"', 'a"b', 'postgres')).toBe(
			'ALTER TABLE "weird.schema"."Table Name" DROP COLUMN "a""b"'
		)
	})
})

describe('SQL Server identifiers', function () {
	it('brackets schema and table and doubles a closing bracket', function () {
		expect(getTableSqlIdentifier('dbo.users', 'mssql')).toBe('[dbo].[users]')
		expect(getTableSqlIdentifier('sales.order]s', 'mssql')).toBe('[sales].[order]]s]')
	})

	it('keeps a dot inside a bracketed name', function () {
		expect(getTableRefParts('[weird.schema].[t]')).toEqual({
			schemaName: '[weird.schema]',
			tableName: '[t]'
		})
		expect(getTableSqlIdentifier('[weird.schema].[t]', 'mssql')).toBe('[weird.schema].[t]')
	})

	it('brackets columns', function () {
		expect(getColumnSqlIdentifier('first name', 'mssql')).toBe('[first name]')
		expect(buildDropColumnSql('dbo.users', 'a]b', 'mssql')).toBe(
			'ALTER TABLE [dbo].[users] DROP COLUMN [a]]b]'
		)
	})
})

describe('buildRenameTableSql', function () {
	it('renames with ALTER TABLE on postgres and escapes the new name', function () {
		expect(buildRenameTableSql('public.users', 'mem"bers', 'postgres')).toBe(
			'ALTER TABLE "public"."users" RENAME TO "mem""bers"'
		)
	})

	it('uses RENAME TABLE with backticks on mysql and keeps the schema', function () {
		expect(buildRenameTableSql('app.users', 'members', 'mysql')).toBe(
			'RENAME TABLE `app`.`users` TO `app`.`members`'
		)
	})

	it('uses sp_rename on SQL Server', function () {
		expect(buildRenameTableSql("dbo.o'brien", 'members', 'mssql')).toBe(
			"EXEC sp_rename N'[dbo].[o''brien]', N'members'"
		)
	})
})
