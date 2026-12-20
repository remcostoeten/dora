import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMockAdapter, resetMockStore } from '@studio/core/data-provider/adapters/mock'
import { createTauriAdapter } from '@studio/core/data-provider/adapters/tauri'
import { useDatabaseStudioCommands } from '@studio/features/database-studio/hooks/use-database-studio-commands'
import { buildAddColumnSql } from '@studio/features/database-studio/utils/add-column-sql'
import { commands } from '@studio/lib/bindings'

vi.mock('@studio/core/data-provider', () => ({ useIsTauri: () => false }))

const COLUMN = { name: 'age', type: 'INTEGER', nullable: false, defaultValue: '0' }
const CONNECTION_ID = 'demo-ecommerce-001'

afterEach(() => {
	vi.restoreAllMocks()
	resetMockStore()
})

describe('structure actions on a table outside the default schema', () => {
	it('targets the open table, not its bare name', async () => {
		const adapter = {
			dropTable: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
			executeBatch: vi.fn().mockResolvedValue({ ok: true, data: undefined })
		}
		const { result } = renderHook(() =>
			useDatabaseStudioCommands({
				adapter: adapter as never,
				activeConnectionId: 'conn',
				activeConnection: { type: 'postgres' } as never,
				tableId: 'auth.users',
				tableName: 'users',
				tableRefName: 'auth.users',
				tableData: { columns: [], rows: [], totalCount: 0, executionTime: 0 },
				loadTableData: vi.fn(),
				setTableData: vi.fn(),
				setVisibleColumns: vi.fn(),
				setIsDdlLoading: vi.fn(),
				setShowAddColumnDialog: vi.fn(),
				setShowDropTableDialog: vi.fn(),
				notifyActionFailure: vi.fn()
			})
		)

		await act(() => result.current.handleAddColumn(COLUMN))
		await act(() => result.current.handleDropTable())

		expect(adapter.executeBatch).toHaveBeenCalledWith('conn', [
			'ALTER TABLE "auth"."users" ADD COLUMN "age" INTEGER NOT NULL DEFAULT 0'
		])
		expect(adapter.dropTable).toHaveBeenCalledWith('conn', 'auth.users')
	})

	it.each([
		['Postgres', 'DROP TABLE IF EXISTS "app"."users"'],
		['CockroachDB', 'DROP TABLE IF EXISTS "app"."users"'],
		['MySQL', 'DROP TABLE IF EXISTS `app`.`users`'],
		['MariaDB', 'DROP TABLE IF EXISTS `app`.`users`'],
		['DuckDB', 'DROP TABLE IF EXISTS "app"."users"'],
		['Mssql', 'DROP TABLE IF EXISTS [app].[users]'],
		['SQLite', 'DROP TABLE IF EXISTS "users"'],
		['LibSQL', 'DROP TABLE IF EXISTS "users"']
	])('drops the qualified table on %s', async (engine, sql) => {
		vi.spyOn(commands, 'getConnections').mockResolvedValue({
			status: 'ok',
			data: [{ id: 'conn', database_type: { [engine]: {} } } as never]
		})
		const executeBatch = vi
			.spyOn(commands, 'executeBatch')
			.mockResolvedValue({ status: 'ok', data: null as never })

		const result = await createTauriAdapter().dropTable('conn', 'app.users')

		expect(result.ok).toBe(true)
		expect(executeBatch).toHaveBeenCalledWith('conn', [sql])
	})

	it.each([
		['postgres', 'ALTER TABLE "app"."users" ADD COLUMN "age" INTEGER NOT NULL DEFAULT 0'],
		['mysql', 'ALTER TABLE `app`.`users` ADD COLUMN `age` INTEGER NOT NULL DEFAULT 0'],
		['sqlite', 'ALTER TABLE "users" ADD COLUMN "age" INTEGER NOT NULL DEFAULT 0'],
		['mssql', 'ALTER TABLE [app].[users] ADD [age] INTEGER NOT NULL DEFAULT 0']
	] as const)('quotes an added column for %s', (dialect, sql) => {
		expect(buildAddColumnSql('app.users', COLUMN, dialect)).toBe(sql)
	})

	it('runs both against a qualified name in the web demo', async () => {
		const adapter = createMockAdapter()
		const add = await adapter.executeBatch(CONNECTION_ID, [
			buildAddColumnSql('public.customers', COLUMN, 'postgres')
		])
		expect(add.ok).toBe(true)

		const drop = await adapter.dropTable(CONNECTION_ID, 'public.customers')
		const schema = await adapter.getSchema(CONNECTION_ID)
		if (!schema.ok) throw new Error('No schema')
		const names = schema.data.tables.map((table) => table.name)
		expect(drop.ok).toBe(true)
		expect(names).not.toContain('customers')
		expect(names.length).toBeGreaterThan(0)
	})
})
