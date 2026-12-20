import { describe, expect, it, vi } from 'vitest'
import { receiveInSqlConsole, sendToSqlConsole } from '@studio/features/sql-console/console-handoff'

describe('SQL console handoff', () => {
	it('keeps a request until the console mounts and delivers it once', () => {
		sendToSqlConsole('dora-open-table-in-sql', { tableName: 'public.orders' })

		const first = vi.fn()
		receiveInSqlConsole('dora-open-table-in-sql', first)()
		expect(first).toHaveBeenCalledExactlyOnceWith({ tableName: 'public.orders' })

		const second = vi.fn()
		receiveInSqlConsole('dora-open-table-in-sql', second)()
		expect(second).not.toHaveBeenCalled()
	})

	it('delivers straight away while the console listens', () => {
		const handler = vi.fn()
		const stop = receiveInSqlConsole('dora-open-sql-content', handler)
		sendToSqlConsole('dora-open-sql-content', { sql: 'select 1' })
		stop()
		expect(handler).toHaveBeenCalledExactlyOnceWith({ sql: 'select 1' })
	})
})
