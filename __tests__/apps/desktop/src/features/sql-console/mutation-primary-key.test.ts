import { describe, expect, it } from 'vitest'
import {
	checkResultRelation,
	previousCellValue,
	resolveMutationPrimaryKey,
	resultRowKey,
	type MutationPrimaryKeyResolution,
	type ResultTarget
} from '@/features/sql-console/mutation-primary-key'
import type { TableInfo } from '@/features/sql-console/types'
import type { DatabaseType } from '@studio/features/connections/types'
import type { ColumnOrigin } from '@studio/features/database-studio/types'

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

function targetOf(resolution: MutationPrimaryKeyResolution): ResultTarget {
	if (resolution.kind !== 'ok') throw new Error(resolution.reason)
	return resolution
}

function mapping(resolution: MutationPrimaryKeyResolution) {
	const { name, tableName, key, editableColumns } = targetOf(resolution)
	const columns = Object.entries(editableColumns).map(([shown, column]) => [shown, column.name])
	return {
		name,
		tableName,
		primaryKeyColumn: key.name,
		editableColumns: Object.fromEntries(columns)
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
		expect(mapping(resolution)).toEqual({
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
		expect(mapping(resolution)).toEqual({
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
		expect(mapping(resolution)).toEqual({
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

	it('picks the public table for an unqualified Postgres name, and none without one', function () {
		function resolve(...schemas: string[]) {
			return resolveMutationPrimaryKey({
				executedQuery: 'SELECT id FROM users',
				databaseType: 'postgres',
				resultColumns: ['id'],
				schemaTables: schemas.map((schema) =>
					makeTable('users', [{ name: 'id', primaryKey: true }], schema)
				)
			})
		}
		expect(targetOf(resolve('auth', 'public')).schema).toBe('public')
		expect(resolve('auth', 'audit').kind).toBe('disabled')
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
		expect(mapping(resolution)).toEqual({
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
		expect(mapping(resolution)).toEqual({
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

const POSTGRES_ORIGIN: ColumnOrigin = { postgres: { tableOid: 42, columnId: 1, typeOid: 23 } }

function sqliteOrigin(database = 'main', lossyRows: number[] | null = []): ColumnOrigin {
	return { sqlite: { database, table: 'users', column: 'id' }, lossyRows }
}

function typedTable(keyType: string, schema?: string): TableInfo {
	return {
		name: 'users',
		schema,
		type: 'table',
		rowCount: 0,
		columns: [
			{ name: 'id', type: keyType, primaryKey: true },
			{ name: 'name', type: 'varchar(50)' }
		]
	}
}

describe('ordinary results stay editable', () => {
	const uuid = '7b6f0f4e-1d2c-4c4e-9a3b-0a1b2c3d4e5f'
	const big = '9007199254740993'
	type Case = [
		databaseType: DatabaseType,
		schema: string | undefined,
		keyType: string,
		value: unknown,
		origin?: ColumnOrigin
	]
	function postgres(typeOid: number): ColumnOrigin {
		return { postgres: { tableOid: 42, columnId: 1, typeOid } }
	}
	const cases: Case[] = [
		['postgres', 'public', 'integer', 7, postgres(23)],
		['postgres', 'public', 'bigint', big, postgres(20)],
		['postgres', 'public', 'uuid', uuid, postgres(2950)],
		['postgres', 'public', 'character', 'ab  ', postgres(1042)],
		['postgres', 'public', 'character varying', 'ab', postgres(1043)],
		['postgres', 'public', 'USER-DEFINED', 'a domain over text', postgres(25)],
		['postgres', 'public', 'integer', '7'],
		['postgres', 'public', 'uuid', uuid],
		['cockroach', 'public', 'INT8', big, postgres(20)],
		['cockroach', 'public', 'STRING', 'ab', postgres(25)],
		['cockroach', 'public', 'uuid', uuid, postgres(2950)],
		['mysql', 'app', 'int', '7'],
		['mysql', 'app', 'bigint(20) unsigned', '18446744073709551615'],
		['mysql', 'app', 'char(36)', uuid],
		['mysql', 'app', 'varchar(191)', 'ab'],
		['mariadb', 'app', 'int(11)', '7'],
		['mariadb', 'app', 'uuid', uuid],
		['mssql', 'dbo', 'int', 7],
		['mssql', 'dbo', 'bigint', big],
		['mssql', 'dbo', 'nchar(10)', 'ab'],
		['mssql', 'dbo', 'uniqueidentifier', uuid],
		['sqlite', undefined, 'INTEGER', 7, sqliteOrigin()],
		['sqlite', undefined, 'INTEGER', big, sqliteOrigin()],
		['sqlite', undefined, 'CHAR(36)', uuid, sqliteOrigin()],
		['sqlite', undefined, '', 'ab', sqliteOrigin()],
		['libsql', undefined, 'INTEGER', 7, { mayBeTemporary: false, lossyRows: [] }],
		['libsql', undefined, 'TEXT', uuid, { mayBeTemporary: false, lossyRows: [] }],
		['d1', undefined, 'INTEGER', 7],
		['d1', undefined, 'NCHAR(36)', uuid],
		['duckdb', 'main', 'INTEGER', 7],
		['duckdb', 'main', 'UBIGINT', '18446744073709551615'],
		['duckdb', 'main', 'UUID', uuid],
		['duckdb', 'main', 'VARCHAR', 'ab']
	]
	for (const [databaseType, schema, keyType, value, origin] of cases) {
		it(`${databaseType} with a ${keyType || 'typeless'} key ${origin ? 'and' : 'without'} origins`, () => {
			for (const executedQuery of [
				'SELECT * FROM users',
				'SELECT id, name FROM users WHERE id IS NOT NULL ORDER BY name'
			]) {
				const target = targetOf(
					resolveMutationPrimaryKey({
						executedQuery,
						databaseType,
						currentDatabase: 'app',
						resultColumns: ['id', 'name'],
						columnDefinitions: [{ ...makeColumn('id', false), origin }],
						schemaTables: [typedTable(keyType, schema)]
					})
				)
				expect(Object.keys(target.editableColumns)).toEqual(['name'])
				expect(resultRowKey(target, { id: value }, 0)?.value).toBe(value)
			}
		})
	}
})

describe('dialect and catalog checks', () => {
	it('keeps unqualified libSQL results read-only only while a temporary table may hide the real one', () => {
		function resolve(source: string, mayBeTemporary: boolean) {
			return resolveMutationPrimaryKey({
				databaseType: 'libsql',
				resultColumns: ['id'],
				columnDefinitions: [
					{ ...makeColumn('id', true), origin: { mayBeTemporary, lossyRows: [] } }
				],
				schemaTables: [typedTable('INTEGER')],
				executedQuery: 'SELECT * FROM ' + source
			}).kind
		}
		expect(resolve('users', false)).toBe('ok')
		expect(resolve('users', true)).toBe('disabled')
		expect(resolve('main.users', true)).toBe('ok')
		expect(resolve('temp.users', true)).toBe('disabled')
		expect(resolve('other.users', false)).toBe('disabled')
	})

	it('makes only the rows with an unsafe key read-only', () => {
		const args = {
			databaseType: 'sqlite' as const,
			executedQuery: 'SELECT * FROM users',
			resultColumns: ['id', 'name'],
			columnDefinitions: [{ ...makeColumn('id', true), origin: sqliteOrigin('main', [1]) }],
			schemaTables: [typedTable('')]
		}
		const target = targetOf(resolveMutationPrimaryKey(args))
		expect(resultRowKey(target, { id: 'ab' }, 0)).toEqual({ value: 'ab', integer: false })
		expect(resultRowKey(target, { id: '0xDEAD' }, 1)).toBeNull()
		expect(resultRowKey(target, { id: null }, 2)).toBeNull()
		expect(resultRowKey(target, { id: { a: 1 } }, 3)).toBeNull()
		expect(resultRowKey(target, { id: 2 ** 53 }, 4)).toBeNull()
		expect(resultRowKey(target, { id: '9007199254740993' }, 5)).toBeNull()

		const unlisted = [{ ...makeColumn('id', true), origin: sqliteOrigin('main', null) }]
		const lossy = targetOf(resolveMutationPrimaryKey({ ...args, columnDefinitions: unlisted }))
		expect(resultRowKey(lossy, { id: 'ab' }, 0)).toBeNull()
	})

	it('refuses key types that do not round-trip and tables another database shadows', () => {
		for (const type of ['jsonb', 'numeric', 'real', 'timestamp', 'bytea', 'int[]']) {
			expect(
				resolveMutationPrimaryKey({
					databaseType: 'postgres',
					executedQuery: 'SELECT * FROM users',
					resultColumns: ['id'],
					schemaTables: [typedTable(type, 'public')]
				}).kind
			).toBe('disabled')
		}
		for (const origin of [undefined, sqliteOrigin('temp'), sqliteOrigin('other')]) {
			expect(
				resolveMutationPrimaryKey({
					databaseType: 'sqlite',
					executedQuery: 'SELECT * FROM users',
					resultColumns: ['id'],
					columnDefinitions: [{ ...makeColumn('id', true), origin }],
					schemaTables: [typedTable('INTEGER')]
				}).kind
			).toBe('disabled')
		}
	})

	it('compares the old value only when it round-trips', () => {
		const target = targetOf(
			resolveMutationPrimaryKey({
				databaseType: 'postgres',
				executedQuery: 'SELECT * FROM users',
				resultColumns: ['id', 'name', 'seen', 'score', 'active'],
				columnDefinitions: [{ ...makeColumn('id', true), origin: POSTGRES_ORIGIN }],
				schemaTables: [
					{
						...typedTable('integer', 'public'),
						columns: [
							{ name: 'id', type: 'integer', primaryKey: true },
							{ name: 'name', type: 'text' },
							{ name: 'seen', type: 'timestamp with time zone' },
							{ name: 'score', type: 'numeric' },
							{ name: 'active', type: 'boolean' }
						]
					}
				]
			})
		)
		function previous(column: string, value: unknown) {
			return previousCellValue(target, target.editableColumns[column], 0, value)
		}
		expect(previous('name', 'Alice')).toEqual({ value: 'Alice', integer: false })
		expect(previous('active', true)).toEqual({ value: true, integer: false })
		expect(previous('seen', null)).toEqual({ value: null, integer: false })
		expect(previous('seen', '2026-01-01 10:00:00 UTC')).toBeNull()
		expect(previous('score', '1.50')).toBeNull()
	})

	const columns = [{ name: 'id', primaryKey: true }, { name: 'name' }]
	for (const databaseType of ['postgres', 'cockroach'] as const) {
		it('preserves quoted names and folds only bare words on ' + databaseType, () => {
			const args = {
				databaseType,
				schemaTables: [makeTable('users', [...columns, { name: 'ID' }], 'public')],
				resultColumns: ['id', 'name'],
				columnDefinitions: [{ ...makeColumn('id', true), origin: POSTGRES_ORIGIN }]
			}
			for (const [executedQuery, resultColumns] of [
				['SELECT "ID", name FROM users', ['ID', 'name']],
				['SELECT "ID" AS id, name FROM users', ['id', 'name']],
				['SELECT * FROM "Users"', ['id', 'name']]
			] as const) {
				expect(
					resolveMutationPrimaryKey({
						...args,
						executedQuery,
						resultColumns: [...resultColumns]
					}).kind
				).toBe('disabled')
			}
			const target = resolveMutationPrimaryKey({
				...args,
				executedQuery: 'SELECT ID, "ID", NAME FROM USERS',
				resultColumns: ['id', 'ID', 'name']
			})
			expect(mapping(target)).toEqual({
				name: 'id',
				tableName: 'public.users',
				primaryKeyColumn: 'id',
				editableColumns: { ID: 'ID', name: 'name' }
			})
			expect(targetOf(target).postgres).toEqual({
				tableOid: 42,
				columnId: 1,
				identifier: '"users"'
			})
		})
	}

	for (const databaseType of ['sqlite', 'mssql', 'duckdb'] as const) {
		it('requires an unambiguous case-insensitive mapping on ' + databaseType, () => {
			const args = {
				databaseType,
				columnDefinitions: [{ ...makeColumn('ID', true), origin: sqliteOrigin() }],
				executedQuery: 'SELECT ID, NAME FROM USERS',
				resultColumns: ['ID', 'NAME']
			}
			const schema = databaseType === 'sqlite' ? undefined : 'main'
			const target = resolveMutationPrimaryKey({
				...args,
				schemaTables: [makeTable('users', columns, schema)]
			})
			expect(mapping(target)).toEqual({
				name: 'ID',
				tableName: schema ? 'main.users' : 'users',
				primaryKeyColumn: 'id',
				editableColumns: { NAME: 'name' }
			})
			for (const schemaTables of [
				[makeTable('users', [...columns, { name: 'ID' }], schema)],
				[makeTable('users', columns, schema), makeTable('Users', columns, 'other')]
			]) {
				expect(resolveMutationPrimaryKey({ ...args, schemaTables }).kind).toBe('disabled')
			}
		})
	}

	for (const databaseType of ['mysql', 'mariadb'] as const) {
		it('requires the exact table name on ' + databaseType, () => {
			function resolve(source: string, currentDatabase: string | undefined, names: string[]) {
				return resolveMutationPrimaryKey({
					databaseType,
					currentDatabase,
					executedQuery: 'SELECT ID, name FROM ' + source,
					resultColumns: ['ID', 'name'],
					schemaTables: names.map((name) => makeTable(name, columns, 'app'))
				})
			}
			expect(resolve('Users', 'app', ['users']).kind).toBe('disabled')
			expect(resolve('App.users', 'app', ['users']).kind).toBe('disabled')
			expect(targetOf(resolve('Users', 'app', ['users', 'Users'])).table).toBe('Users')
			expect(targetOf(resolve('users', 'App', ['users'])).schema).toBe('app')
			expect(targetOf(resolve('users', undefined, ['users'])).schema).toBe('app')
		})
	}

	it('keeps schema and table apart when a name contains a dot', () => {
		const target = targetOf(
			resolveMutationPrimaryKey({
				databaseType: 'mssql',
				executedQuery: 'SELECT * FROM [dbo].[user.accounts]',
				resultColumns: ['id'],
				schemaTables: [makeTable('user.accounts', columns, 'dbo')]
			})
		)
		expect([target.schema, target.table]).toEqual(['dbo', 'user.accounts'])
	})

	it('checks the source relation, including inheritance and partitions', async () => {
		const target = targetOf(
			resolveMutationPrimaryKey({
				executedQuery: 'SELECT * FROM "Us""ers"',
				databaseType: 'postgres',
				schemaTables: [makeTable('Us"ers', columns, 'public')],
				columnDefinitions: [{ ...makeColumn('id', true), origin: POSTGRES_ORIGIN }],
				resultColumns: ['id', 'name']
			})
		)
		const table = {
			schema: 'public',
			name: 'Us"ers',
			kind: 'r',
			has_children: false,
			table_oid: 42,
			key_number: 1
		}
		for (const [change, allowed] of [
			[{}, true],
			[{ kind: 'p', has_children: true }, true],
			[{ has_children: true }, false],
			[{ kind: 'v' }, false],
			[{ schema: 'audit' }, false],
			[{ key_number: 2 }, false]
		] as const) {
			const relation = { ...table, ...change }
			const check = await checkResultRelation(
				{
					resolvePostgresRelation: async (_connection, tableOid, identifier, key) => {
						expect([tableOid, identifier, key]).toEqual([42, '"Us""ers"', 'id'])
						return { ok: true, data: relation }
					}
				},
				'conn',
				target
			)
			expect(check.ok).toBe(allowed)
			if (check.ok)
				expect(check.postgres).toEqual({
					table_oid: 42,
					key_number: 1,
					partitioned: relation.kind === 'p'
				})
		}
		for (const resolvePostgresRelation of [
			async () => ({ ok: false as const, error: 'offline' }),
			async () => {
				throw new Error('offline')
			}
		]) {
			const check = await checkResultRelation({ resolvePostgresRelation }, 'conn', target)
			expect(check).toMatchObject({ ok: false, reason: expect.stringContaining('offline') })
		}
	})
})
