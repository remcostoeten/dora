import { describe, expect, it } from 'vitest'
import {
	resolveMutationPrimaryKey,
	checkResultRelation
} from '@/features/sql-console/mutation-primary-key'
import type { TableInfo } from '@/features/sql-console/types'

function makeColumn(name: string, primaryKey: boolean) {
	return { name, type: 'integer', nullable: false, primaryKey }
}

function makeTable(
	name: string,
	columns: { name: string; primaryKey?: boolean }[],
	schema?: string,
	type: 'table' | 'view' = 'table'
): TableInfo {
	return {
		name,
		schema,
		type,
		rowCount: 0,
		columns: columns.map(function (column) {
			return { name: column.name, type: 'integer', primaryKey: column.primaryKey ?? false }
		})
	}
}

describe('resolveMutationPrimaryKey', function () {
	it('refuses to infer a missing table from result metadata', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'users',
			executedQuery: 'SELECT user_id, name FROM users',
			resultColumns: ['user_id', 'name'],
			columnDefinitions: [makeColumn('user_id', true), makeColumn('name', false)],
			schemaTables: []
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations when there is no executedQuery', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'users',
			executedQuery: undefined,
			resultColumns: ['id'],
			columnDefinitions: [makeColumn('id', true)],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }])]
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations for non-plain SELECT queries (CTE, join, DISTINCT, GROUP BY, UNION, DML)', function () {
		const schemaTables = [
			makeTable('users', [{ name: 'id', primaryKey: true }, { name: 'name' }])
		]
		const queries = [
			'WITH u AS (SELECT * FROM users) SELECT * FROM u',
			'SELECT u.id, u.name FROM users u JOIN orders o ON o.user_id = u.id',
			'SELECT DISTINCT id, name FROM users',
			'SELECT id, name FROM users GROUP BY id, name',
			'SELECT id, name FROM users UNION SELECT id, name FROM users',
			'UPDATE users SET name = 1 RETURNING id, name',
			'SELECT id, name FROM users; DELETE FROM users'
		]
		for (const executedQuery of queries) {
			const resolution = resolveMutationPrimaryKey({
				sourceTable: 'users',
				executedQuery,
				resultColumns: ['id', 'name'],
				columnDefinitions: [makeColumn('id', true), makeColumn('name', false)],
				schemaTables
			})
			expect(resolution.kind).toBe('disabled')
		}
	})

	it('does NOT fall back to a column merely named "id"', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'staging_events',
			executedQuery: 'SELECT id, payload FROM staging_events',
			resultColumns: ['id', 'payload'],
			columnDefinitions: [makeColumn('id', false), makeColumn('payload', false)],
			schemaTables: [makeTable('staging_events', [{ name: 'id' }, { name: 'payload' }])]
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('resolves the primary key from the schema when the result carries no PK metadata', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'users',
			executedQuery: 'SELECT id, name FROM users',
			resultColumns: ['id', 'name'],
			columnDefinitions: [makeColumn('id', false), makeColumn('name', false)],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }, { name: 'name' }])]
		})
		expect(resolution).toEqual({
			kind: 'ok',
			name: 'id',
			tableName: 'users',
			primaryKeyColumn: 'id',
			editableColumns: { name: 'name' }
		})
	})

	it('resolves a non-id primary key from the schema', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'users',
			executedQuery: 'SELECT * FROM users',
			resultColumns: ['user_uuid', 'name'],
			columnDefinitions: [],
			schemaTables: [
				makeTable('users', [{ name: 'user_uuid', primaryKey: true }, { name: 'name' }])
			]
		})
		expect(resolution).toEqual({
			kind: 'ok',
			name: 'user_uuid',
			tableName: 'users',
			primaryKeyColumn: 'user_uuid',
			editableColumns: { name: 'name' }
		})
	})

	it('matches schema-qualified source tables against the schema list', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'public.users',
			executedQuery: 'SELECT id FROM public.users',
			resultColumns: ['id'],
			columnDefinitions: [],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }], 'public')]
		})
		expect(resolution).toEqual({
			kind: 'ok',
			name: 'id',
			tableName: 'public.users',
			primaryKeyColumn: 'id',
			editableColumns: {}
		})
	})

	it('does not match a table from a different schema', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'audit.users',
			executedQuery: 'SELECT id FROM audit.users',
			resultColumns: ['id'],
			columnDefinitions: [],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }], 'public')]
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations when an unqualified table exists in multiple schemas', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'users',
			executedQuery: 'SELECT id FROM users',
			resultColumns: ['id'],
			columnDefinitions: [makeColumn('id', true)],
			schemaTables: [
				makeTable('users', [{ name: 'id', primaryKey: true }], 'public'),
				makeTable('users', [{ name: 'id', primaryKey: true }], 'audit')
			]
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations on views', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'active_users',
			executedQuery: 'SELECT id FROM active_users',
			resultColumns: ['id'],
			columnDefinitions: [makeColumn('id', true)],
			schemaTables: [
				makeTable('active_users', [{ name: 'id', primaryKey: true }], 'public', 'view')
			]
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations when the primary key is aliased or shadowed', function () {
		const schemaTables = [
			makeTable('users', [
				{ name: 'id', primaryKey: true },
				{ name: 'manager_id' },
				{ name: 'name' }
			])
		]

		expect(
			resolveMutationPrimaryKey({
				executedQuery: 'SELECT manager_id AS id, name FROM users',
				resultColumns: ['id', 'name'],
				schemaTables
			}).kind
		).toBe('disabled')

		expect(
			resolveMutationPrimaryKey({
				executedQuery: 'SELECT id AS user_id, name FROM users',
				resultColumns: ['user_id', 'name'],
				schemaTables
			}).kind
		).toBe('disabled')

		expect(
			resolveMutationPrimaryKey({
				executedQuery: 'SELECT *, manager_id AS id FROM users',
				resultColumns: ['id', 'manager_id', 'name'],
				schemaTables
			}).kind
		).toBe('disabled')
	})

	it('marks computed and aliased non-PK columns read-only while keeping plain columns editable', function () {
		const resolution = resolveMutationPrimaryKey({
			executedQuery:
				'SELECT id, name, UPPER(name) AS upper_name, email AS contact FROM users',
			resultColumns: ['id', 'name', 'upper_name', 'contact'],
			schemaTables: [
				makeTable('users', [
					{ name: 'id', primaryKey: true },
					{ name: 'name' },
					{ name: 'email' }
				])
			]
		})
		expect(resolution).toEqual({
			kind: 'ok',
			name: 'id',
			tableName: 'users',
			primaryKeyColumn: 'id',
			editableColumns: {
				name: 'name'
			}
		})
	})

	it('disables mutations for composite primary keys declared in the result', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'memberships',
			executedQuery: 'SELECT user_id, team_id FROM memberships',
			resultColumns: ['user_id', 'team_id'],
			columnDefinitions: [makeColumn('user_id', true), makeColumn('team_id', true)],
			schemaTables: []
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations for composite primary keys declared in the schema', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'memberships',
			executedQuery: 'SELECT user_id, team_id FROM memberships',
			resultColumns: ['user_id', 'team_id'],
			columnDefinitions: [],
			schemaTables: [
				makeTable('memberships', [
					{ name: 'user_id', primaryKey: true },
					{ name: 'team_id', primaryKey: true }
				])
			]
		})
		expect(resolution).toEqual({
			kind: 'disabled',
			reason: 'Composite primary keys are not yet supported for SQL result mutations.'
		})
	})

	it('disables mutations when the primary key column is not in the result set', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'users',
			executedQuery: 'SELECT name, email FROM users',
			resultColumns: ['name', 'email'],
			columnDefinitions: [],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }, { name: 'name' }])]
		})
		expect(resolution.kind).toBe('disabled')
		if (resolution.kind === 'disabled') {
			expect(resolution.reason).toContain('"id"')
		}
	})

	it('matches primary key names case-insensitively and returns exact schema column names', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'Users',
			executedQuery: 'SELECT ID, Name FROM Users',
			resultColumns: ['ID', 'Name'],
			columnDefinitions: [],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }, { name: 'name' }])]
		})
		expect(resolution).toEqual({
			kind: 'ok',
			name: 'ID',
			tableName: 'users',
			primaryKeyColumn: 'id',
			editableColumns: {
				Name: 'name'
			}
		})
	})

	it('disables mutations when the table is unknown to the schema and result has no PK metadata', function () {
		const resolution = resolveMutationPrimaryKey({
			sourceTable: 'mystery_table',
			executedQuery: 'SELECT id FROM mystery_table',
			resultColumns: ['id'],
			columnDefinitions: [],
			schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }])]
		})
		expect(resolution.kind).toBe('disabled')
	})

	it('disables mutations for MySQL double-quoted PK columns and dotted quoted table names', function () {
		expect(
			resolveMutationPrimaryKey({
				executedQuery: 'SELECT "id", name FROM users',
				databaseType: 'mysql',
				resultColumns: ['id', 'name'],
				schemaTables: [
					makeTable('users', [{ name: 'id', primaryKey: true }, { name: 'name' }])
				]
			}).kind
		).toBe('disabled')

		expect(
			resolveMutationPrimaryKey({
				executedQuery: 'SELECT id FROM "public.users"',
				databaseType: 'postgres',
				resultColumns: ['id'],
				schemaTables: [makeTable('users', [{ name: 'id', primaryKey: true }], 'public')]
			}).kind
		).toBe('disabled')
	})
})

describe('dialect and catalog checks', () => {
	const columns = [{ name: 'id', primaryKey: true }, { name: 'name' }]
	for (const databaseType of ['postgres', 'cockroach'] as const) {
		it('preserves quoted names and folds only bare words on ' + databaseType, () => {
			const schemaTables = [makeTable('users', [...columns, { name: 'ID' }], 'public')]
			const args = { databaseType, schemaTables, resultColumns: ['ID', 'name'] }
			expect(
				resolveMutationPrimaryKey({
					...args,
					executedQuery: 'SELECT "ID", name FROM users'
				}).kind
			).toBe('disabled')
			expect(
				resolveMutationPrimaryKey({
					...args,
					executedQuery: 'SELECT "ID" AS id, name FROM users',
					resultColumns: ['id', 'name']
				}).kind
			).toBe('disabled')
			expect(
				resolveMutationPrimaryKey({
					...args,
					executedQuery: 'SELECT ID, "ID", NAME FROM USERS',
					resultColumns: ['id', 'ID', 'name']
				})
			).toMatchObject({
				kind: 'ok',
				name: 'id',
				editableColumns: { ID: 'ID', name: 'name' },
				relationIdentifier: '"users"'
			})
			expect(
				resolveMutationPrimaryKey({
					...args,
					executedQuery: 'SELECT * FROM "Users"',
					resultColumns: ['id', 'name']
				}).kind
			).toBe('disabled')
		})
	}
	for (const databaseType of ['mysql', 'mariadb', 'sqlite', 'mssql'] as const) {
		it('requires an unambiguous case-insensitive mapping on ' + databaseType, () => {
			const schema = databaseType === 'sqlite' ? 'main' : 'app'
			const args = {
				databaseType,
				currentDatabase: 'app',
				executedQuery:
					databaseType === 'mssql'
						? 'SELECT [ID], [NAME] FROM [USERS]'
						: 'SELECT `ID`, `NAME` FROM `USERS`',
				resultColumns: ['ID', 'NAME']
			}
			expect(
				resolveMutationPrimaryKey({
					...args,
					schemaTables: [makeTable('users', columns, schema)]
				})
			).toEqual({
				kind: 'ok',
				name: 'ID',
				tableName: schema + '.users',
				primaryKeyColumn: 'id',
				editableColumns: { NAME: 'name' }
			})
			expect(
				resolveMutationPrimaryKey({
					...args,
					schemaTables: [makeTable('users', [...columns, { name: 'ID' }], schema)]
				}).kind
			).toBe('disabled')
			const duplicates = [
				makeTable('users', columns, schema),
				makeTable('users', columns, 'other')
			]
			expect(resolveMutationPrimaryKey({ ...args, schemaTables: duplicates }).kind).toBe(
				databaseType === 'mssql' ? 'disabled' : 'ok'
			)
		})
	}
	it('checks the exact quoted relation, including inheritance and partitions', async () => {
		const target = resolveMutationPrimaryKey({
			executedQuery: 'SELECT * FROM "Us""ers"',
			databaseType: 'postgres',
			schemaTables: [makeTable('Us"ers', columns, 'public')],
			resultColumns: ['id', 'name']
		})
		if (target.kind !== 'ok') throw new Error(target.reason)
		for (const [schema, kind, children, allowed] of [
			['public', 'r', false, true],
			['public', 'p', true, true],
			['public', 'r', true, false],
			['public', 'v', false, false],
			['audit', 'r', false, false]
		] as const) {
			const reason = await checkResultRelation(
				{
					resolvePostgresRelation: async (_, identifier) => {
						expect(identifier).toBe('"Us""ers"')
						return { ok: true, data: [schema, 'Us"ers', kind, children] }
					}
				},
				'conn',
				target
			)
			expect(reason === null).toBe(allowed)
		}
		expect(
			await checkResultRelation(
				{ resolvePostgresRelation: async () => ({ ok: false, error: 'offline' }) },
				'conn',
				target
			)
		).toContain('offline')
		expect(
			await checkResultRelation(
				{
					resolvePostgresRelation: async () => {
						throw new Error('timeout')
					}
				},
				'conn',
				target
			)
		).toContain('timeout')
	})
})
