import { describe, expect, it } from 'vitest'
import {
	analyzeEditableSelect,
	extractMutationSourceTable
} from '@/features/sql-console/query-target'

describe('extractMutationSourceTable', function () {
	it('extracts a simple select source table', function () {
		expect(extractMutationSourceTable('SELECT * FROM users LIMIT 10')).toBe('users')
	})

	it('extracts a schema-qualified select source table', function () {
		expect(extractMutationSourceTable('SELECT * FROM public.users')).toBe('public.users')
	})

	it('extracts quoted identifiers', function () {
		expect(extractMutationSourceTable('SELECT * FROM "public"."user accounts"')).toBe(
			'public.user accounts'
		)
	})

	it('extracts update targets', function () {
		expect(extractMutationSourceTable('UPDATE public.users SET name = 1 RETURNING *')).toBe(
			'public.users'
		)
	})

	it('extracts delete targets', function () {
		expect(extractMutationSourceTable('DELETE FROM users WHERE id = 1 RETURNING *')).toBe(
			'users'
		)
	})

	it('extracts insert targets', function () {
		expect(extractMutationSourceTable('INSERT INTO users (id) VALUES (1) RETURNING *')).toBe(
			'users'
		)
	})

	it('extracts drizzle from targets', function () {
		expect(extractMutationSourceTable('db.select().from(public.users).limit(10);')).toBe(
			'public.users'
		)
	})

	it('refuses join queries', function () {
		expect(
			extractMutationSourceTable(
				'SELECT users.id FROM users JOIN orders ON orders.user_id = users.id'
			)
		).toBeUndefined()
	})

	it('refuses comma joins', function () {
		expect(extractMutationSourceTable('SELECT * FROM users, orders')).toBeUndefined()
	})
})

describe('analyzeEditableSelect', function () {
	it('accepts a plain single-table SELECT with star and clauses', function () {
		expect(
			analyzeEditableSelect(
				'-- fetch active users\nSELECT * FROM public.users WHERE active = true ORDER BY id DESC LIMIT 25;'
			)
		).toEqual({
			tableName: 'public.users',
			schema: 'public',
			table: 'users',
			alias: undefined,
			projections: [{ kind: 'star' }]
		})
	})

	it('classifies plain columns, qualified columns, aliased columns, and expressions', function () {
		expect(
			analyzeEditableSelect(
				'SELECT u.id, u.name, u.manager_id AS parent_id, UPPER(u.email) AS email_upper FROM users AS u'
			)
		).toEqual({
			tableName: 'users',
			schema: undefined,
			table: 'users',
			alias: 'u',
			projections: [
				{ kind: 'column', sourceName: 'id', outputName: 'id' },
				{ kind: 'column', sourceName: 'name', outputName: 'name' },
				{ kind: 'column', sourceName: 'manager_id', outputName: 'parent_id' },
				{ kind: 'expression', outputName: 'email_upper' }
			]
		})
	})

	it('handles backtick and bracket quoted identifiers', function () {
		expect(analyzeEditableSelect('SELECT `id`, `name` FROM `app`.`users`', 'mysql')).toEqual({
			tableName: 'app.users',
			schema: 'app',
			table: 'users',
			alias: undefined,
			projections: [
				{ kind: 'column', sourceName: 'id', outputName: 'id' },
				{ kind: 'column', sourceName: 'name', outputName: 'name' }
			]
		})

		expect(analyzeEditableSelect('SELECT TOP (10) [id] FROM [dbo].[users]', 'mssql')).toEqual({
			tableName: 'dbo.users',
			schema: 'dbo',
			table: 'users',
			alias: undefined,
			projections: [{ kind: 'column', sourceName: 'id', outputName: 'id' }]
		})
	})

	it('ignores keywords inside comments and string literals', function () {
		expect(
			analyzeEditableSelect(
				"/* JOIN orders UNION SELECT 1 */ SELECT id, 'GROUP BY x' AS note FROM users WHERE note <> 'DISTINCT'"
			)
		).toEqual({
			tableName: 'users',
			schema: undefined,
			table: 'users',
			alias: undefined,
			projections: [
				{ kind: 'column', sourceName: 'id', outputName: 'id' },
				{ kind: 'expression', outputName: 'note' }
			]
		})
	})

	it('rejects CTEs, joins, comma joins, ONLY modifier, and FROM subqueries', function () {
		expect(
			analyzeEditableSelect('WITH active AS (SELECT * FROM users) SELECT * FROM active')
		).toBeNull()
		expect(
			analyzeEditableSelect('SELECT u.id FROM users u LEFT JOIN orders o ON o.user_id = u.id')
		).toBeNull()
		expect(analyzeEditableSelect('SELECT * FROM users, orders')).toBeNull()
		expect(analyzeEditableSelect('SELECT * FROM ONLY users')).toBeNull()
		expect(analyzeEditableSelect('SELECT * FROM (SELECT * FROM users) sub')).toBeNull()
	})

	it('rejects DISTINCT, GROUP BY, HAVING, set operations, and unwindowed aggregates', function () {
		expect(analyzeEditableSelect('SELECT DISTINCT id, name FROM users')).toBeNull()
		expect(analyzeEditableSelect('SELECT id FROM users GROUP BY id')).toBeNull()
		expect(analyzeEditableSelect('SELECT id FROM users HAVING count(*) > 1')).toBeNull()
		expect(
			analyzeEditableSelect('SELECT id FROM users UNION ALL SELECT id FROM admins')
		).toBeNull()
		expect(analyzeEditableSelect('SELECT COUNT(*) FROM users')).toBeNull()
		expect(analyzeEditableSelect('SELECT id, SUM(balance) AS total FROM users')).toBeNull()
		expect(analyzeEditableSelect('SELECT id, "sum"(balance) AS total FROM users')).toBeNull()
	})

	it('rejects multi-statement queries, non-SELECT statements, and set-returning functions', function () {
		expect(analyzeEditableSelect('SELECT * FROM users; DROP TABLE users')).toBeNull()
		expect(analyzeEditableSelect('DELETE FROM users WHERE id = 1 RETURNING *')).toBeNull()
		expect(analyzeEditableSelect('UPDATE users SET name = 1 RETURNING *')).toBeNull()
		expect(analyzeEditableSelect('SELECT id, unnest(tags) AS tag FROM users')).toBeNull()
		expect(analyzeEditableSelect('SELECT id, "unnest"(tags) AS tag FROM users')).toBeNull()
	})

	it('rejects MySQL conditional comments and ambiguous double-quoted table names on MySQL', function () {
		expect(
			analyzeEditableSelect('SELECT /*!50000 DISTINCT */ id FROM users', 'mysql')
		).toBeNull()
		expect(analyzeEditableSelect('SELECT * FROM "users"', 'mysql')).toBeNull()
		expect(analyzeEditableSelect('SELECT * FROM "users"', 'mssql')).toBeNull()
		expect(analyzeEditableSelect('SELECT id, "name" FROM users', 'mssql')).toBeNull()
	})
})
