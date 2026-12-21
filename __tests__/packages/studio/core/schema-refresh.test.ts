import { afterEach, describe, expect, it, vi } from 'vitest'
import { notifySchemaChanged, shouldRefreshSchemaAfterQuery } from '@studio/core/schema-refresh'
import {
	putTableSnapshot,
	readTableSnapshot,
	resetWorkspaceStore
} from '@studio/core/workspace-store'

function storeSnapshot() {
	putTableSnapshot({
		connectionId: 'conn-1',
		tableId: 'users',
		columns: [],
		rows: [{ id: 1 }],
		totalCount: 1,
		visibleColumns: [],
		offset: 0,
		limit: 50,
		sort: undefined,
		filters: [],
		conjunction: 'AND',
		filterGroup: { logic: 'AND', conditions: [] },
		fetchedAt: Date.now(),
		executionTime: 1
	})
}

describe('schema refresh for SQL the backend did not report on', () => {
	const onRefresh = vi.fn()
	window.addEventListener('dora-schema-refresh', onRefresh)

	afterEach(() => {
		onRefresh.mockClear()
		resetWorkspaceStore()
	})

	it.each([
		'SELECT * INTO copy FROM users',
		'WITH recent AS (SELECT * FROM users)\nSELECT *\nINTO copy FROM recent',
		'CREATE TABLE orders (id int)',
		'TRUNCATE users',
		'DELETE FROM users WHERE id = 1'
	])('refreshes after %s', (sql) => {
		storeSnapshot()
		notifySchemaChanged('conn-1', sql)
		expect(onRefresh).toHaveBeenCalledTimes(1)
		expect(readTableSnapshot('conn-1', 'users')).toBeUndefined()
	})

	it.each([
		'SELECT created_at FROM users',
		"SELECT 'it''s time to drop into users' AS note",
		'-- DROP TABLE users\n/* INSERT INTO users */ SELECT 1'
	])('leaves everything alone after %s', (sql) => {
		storeSnapshot()
		notifySchemaChanged('conn-1', sql)
		expect(onRefresh).not.toHaveBeenCalled()
		expect(readTableSnapshot('conn-1', 'users')).toBeDefined()
	})

	it('drops stored pages but keeps the schema after a plain update', () => {
		storeSnapshot()
		const sql = "UPDATE users SET note = 'create later'"
		notifySchemaChanged('conn-1', sql)
		expect(shouldRefreshSchemaAfterQuery(sql)).toBe(false)
		expect(onRefresh).not.toHaveBeenCalled()
		expect(readTableSnapshot('conn-1', 'users')).toBeUndefined()
	})
})
