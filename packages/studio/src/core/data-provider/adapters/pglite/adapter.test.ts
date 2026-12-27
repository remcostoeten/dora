import { describe, expect, it, vi } from 'vitest'
import { MOCK_TABLE_DATA } from '../../mock-data'
import { PG_DEMO_CONNECTION_IDS } from '../../demo-connection-ids'
import { PRODUCTS } from '../../mock-data/tables/products'
import { CUSTOMERS } from '../../mock-data/tables/customers'
import type { QueryResult } from '../../types'
import {
	buildRenameTableSql,
	getTableRefId,
	getTableSqlIdentifier
} from '@studio/shared/utils/table-ref'
import { createPgliteAdapter, pgTimestamp } from './adapter'
import {
	demoRows,
	demoTables,
	isDemoDatabaseReady,
	openDemoDatabase,
	prepareDemoDatabase
} from './database'
import { demoChangeOf, requestDemoReset, useDemoState } from '../../demo-state'

const SHOP = 'demo-ecommerce-001'
const adapter = createPgliteAdapter()

async function query(sql: string, connectionId = SHOP): Promise<QueryResult> {
	const result = await adapter.executeQuery(connectionId, sql)
	if (!result.ok) throw new Error(result.error)
	return result.data
}

describe('PGlite demo adapter', { timeout: 30_000 }, () => {
	it('runs the Expensive Products snippet with a real WHERE and ORDER BY', async () => {
		const result = await query('SELECT * FROM products WHERE price > 100 ORDER BY price DESC;')

		const expected = PRODUCTS.filter((product) => Number(product.price) > 100)
			.map((product) => product.price)
			.sort((a, b) => Number(b) - Number(a))
		expect(result.rows.map((row) => row.price)).toEqual(expected)
		expect(result.rows.length).toBeLessThan(PRODUCTS.length)
		expect(result.rows[0].price).toBe('321.50')
	})

	it('groups rows with GROUP BY', async () => {
		const result = await query(
			'SELECT category, count(*)::int AS products FROM products GROUP BY category ORDER BY category'
		)

		const counts = new Map<string, number>()
		for (const product of PRODUCTS) {
			const category = product.category as string
			counts.set(category, (counts.get(category) ?? 0) + 1)
		}
		expect(result.rows).toEqual(
			[...counts.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([category, products]) => ({ category, products }))
		)
	})

	it('joins orders to their line items and the totals agree', async () => {
		const result = await query(`
			SELECT o.id, o.total, sum(i.quantity * i.unit_price) AS line_total
			FROM orders o
			JOIN order_items i ON i.order_id = o.id
			GROUP BY o.id, o.total
			HAVING sum(i.quantity * i.unit_price) <> o.total
		`)

		expect(result.columns).toEqual(['id', 'total', 'line_total'])
		expect(result.rows).toEqual([])
	})

	it('returns the Postgres error for an unknown column', async () => {
		const result = await adapter.executeQuery(SHOP, 'SELECT nope FROM products')

		expect(result).toEqual({ ok: false, error: 'column "nope" does not exist' })
	})

	it('keeps each city in a single country', async () => {
		const result = await query(
			'SELECT city FROM customers GROUP BY city HAVING count(DISTINCT country) > 1'
		)

		expect(result.rows).toEqual([])
		expect(CUSTOMERS).toHaveLength(50)
	})

	it('serves the first table page from the snapshot before Postgres is ready', async () => {
		expect(isDemoDatabaseReady('demo-hr-004')).toBe(false)

		const page = await adapter.fetchTableData('demo-hr-004', 'employees', 0, 10)

		expect(page.ok && page.data.rows).toHaveLength(10)
		await openDemoDatabase('demo-hr-004')
		expect(isDemoDatabaseReady('demo-hr-004')).toBe(true)
	})

	it('filters, sorts and writes table data in Postgres', async () => {
		await adapter.updateCell(SHOP, 'products', 'id', 2, 'price', '101.25')
		const page = await adapter.fetchTableData(
			SHOP,
			'products',
			0,
			50,
			{ column: 'price', direction: 'asc' },
			[{ column: 'price', operator: 'gt', value: '100' }]
		)

		if (!page.ok) throw new Error(page.error)
		expect(page.data.rows[0]).toMatchObject({ id: 2, price: '101.25' })
		expect(page.data.totalCount).toBe(
			PRODUCTS.filter((product) => Number(product.price) > 100).length + 1
		)
	})

	it('reads the live schema after SQL changes it', async () => {
		await query('ALTER TABLE products ADD COLUMN notes text')
		await query(
			'CREATE TABLE wishlists (id serial PRIMARY KEY, customer_id integer REFERENCES customers (id))'
		)

		const schema = await adapter.getSchema(SHOP)
		if (!schema.ok) throw new Error(schema.error)
		const products = schema.data.tables.find((table) => table.name === 'products')
		const wishlists = schema.data.tables.find((table) => table.name === 'wishlists')
		expect(products?.columns.map((column) => column.name)).toContain('notes')
		expect(products?.row_count_estimate).toBe(PRODUCTS.length)
		expect(wishlists?.primary_key_columns).toEqual(['id'])
		expect(wishlists?.columns[1].foreign_key?.referenced_table).toBe('customers')

		const page = await adapter.fetchTableData(SHOP, 'products', 0, 1)
		expect(page.ok && page.data.columns.map((column) => column.name)).toContain('notes')
	})

	it('drops a column through a connection that borrows the shop database', async () => {
		const dropped = await adapter.dropColumn('mock-conn-1', 'products', 'notes')

		expect(dropped).toEqual({ ok: true, data: undefined })
		const columns = await query(
			"SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'notes'"
		)
		expect(columns.rows).toEqual([])
	})

	it.each([
		['Postgres', SHOP, 'public', 'wishlists'],
		['SQLite', 'demo-blog-002', 'main', 'comments']
	])('renames, extends and empties a table in the %s demo', async (_, id, schemaName, name) => {
		const dialect = id === SHOP ? 'postgres' : 'sqlite'
		const tablesOf = async () => {
			const schema = await adapter.getSchema(id)
			return schema.ok ? schema.data.tables : []
		}
		const before = await tablesOf()
		const tableId = getTableRefId(before.find((table) => table.name === name) ?? { name })
		expect(tableId).toBe(`${schemaName}.${name}`)

		const renamed = await adapter.executeBatch(id, [
			buildRenameTableSql(tableId, 'renamed', dialect),
			`ALTER TABLE "renamed" ADD COLUMN "mood" text DEFAULT 'it''s ok'`
		])
		expect(renamed).toEqual({ ok: true, data: undefined })
		const after = await tablesOf()
		expect(after.map((table) => table.name).sort()).toEqual(
			before.map((table) => (table.name === name ? 'renamed' : table.name)).sort()
		)
		expect(before.some((table) => table.name === name)).toBe(true)

		const page = await adapter.fetchTableData(id, `${schemaName}.renamed`, 0, 5)
		expect(page.ok && page.data.columns.map((column) => column.name)).toContain('mood')
		if (id !== SHOP) expect(page.ok && page.data.rows[0].mood).toBe("it's ok")

		const emptied = await adapter.executeBatch(id, [
			`DELETE FROM ${getTableSqlIdentifier(`${schemaName}.renamed`, dialect)}`
		])
		expect(emptied.ok).toBe(true)
		const empty = await adapter.fetchTableData(id, `${schemaName}.renamed`, 0, 5)
		expect(empty.ok && empty.data.totalCount).toBe(0)
	})

	it('rolls a batch back when one statement fails', async () => {
		const result = await adapter.executeBatch(SHOP, [
			'CREATE TABLE half_done (id int)',
			'SELECT * FROM missing_table'
		])

		expect(result.ok).toBe(false)
		const found = await query("SELECT to_regclass('half_done') AS found")
		expect(found.rows).toEqual([{ found: null }])
	})

	it('proves that a refused insert saved nothing', async () => {
		await adapter.executeBatch(SHOP, ['CREATE TABLE imported_tags (name text UNIQUE)'])

		const refused = await adapter.insertRows(SHOP, 'imported_tags', [
			{ name: 'a' },
			{ name: 'a' }
		])

		expect(refused).toMatchObject({ ok: false, savedNothing: true })
		const found = await query('SELECT count(*)::int AS total FROM imported_tags')
		expect(found.rows).toEqual([{ total: 0 }])
	})

	it('duplicates rows in a table the fixtures do not know', async () => {
		await adapter.executeBatch(SHOP, [
			'CREATE TABLE notes_copy (id serial PRIMARY KEY, body text)',
			"INSERT INTO notes_copy (body) VALUES ('a')"
		])

		const copied = await adapter.duplicateRows(SHOP, 'public.notes_copy', 'id', [1])
		expect(copied.ok && copied.data.affected_rows).toBe(1)
	})

	it('cancels a query that has not started running', async () => {
		const pending = adapter.executeQuery('demo-analytics-003', 'SELECT 1 AS one', {
			onStarted: (ids) => void adapter.cancelQueries(ids)
		})

		expect(await pending).toEqual({ ok: false, error: 'Query cancelled' })
	})

	it('keeps an edited row in its place', async () => {
		await adapter.updateCell(SHOP, 'customers', 'id', 2, 'name', 'test')

		const page = await adapter.fetchTableData(SHOP, 'customers', 0, 50)
		expect(page.ok && page.data.rows.map((row) => row.id)).toEqual(
			CUSTOMERS.map((customer) => customer.id)
		)
		expect(page.ok && page.data.rows[1].name).toBe('test')
	})

	it('knows whether SQL changed the demo', async () => {
		const id = 'demo-analytics-003'
		await query('SELECT 1', id)
		useDemoState.setState({ unsaved: {} })
		expect(demoChangeOf(id)).toBeUndefined()

		await query('WITH made AS (SELECT 1) SELECT * FROM made; CREATE TABLE notes (id int)', id)
		expect(demoChangeOf(id)).toBe('changed')
	})

	it('generates the same sample rows on every load', async () => {
		vi.resetModules()
		const again = await import('../../mock-data')

		expect(again.MOCK_TABLE_DATA).not.toBe(MOCK_TABLE_DATA)
		for (const id of PG_DEMO_CONNECTION_IDS) {
			for (const { name } of demoTables(id)) {
				expect(again.MOCK_TABLE_DATA[`${id}:${name}`]).toEqual(demoRows(id, name))
			}
		}
	})

	it('keeps changes when a demo opens again, until it is reset', async () => {
		const id = 'demo-hr-004'
		const db = await openDemoDatabase(id)
		await prepareDemoDatabase(id, db)
		useDemoState.setState({ unsaved: {} })
		const readTables = async () => {
			const { rows } = await db.query<{ name: string }>(
				"SELECT tablename AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1"
			)
			return rows.map((row) => row.name)
		}
		const original = await readTables()
		await query(
			'CREATE SCHEMA mine; CREATE TABLE mine.notes (id int); DROP TABLE employees CASCADE',
			id
		)
		const changed = await readTables()

		await prepareDemoDatabase(id, db)
		expect(await readTables()).toEqual(changed)

		requestDemoReset(id)
		await prepareDemoDatabase(id, db)
		expect(await readTables()).toEqual(original)
		expect(demoChangeOf(id)).toBeUndefined()
	})

	it('prints snapshot timestamps the way Postgres does', () => {
		expect(pgTimestamp('2026-06-01T12:34:56.780Z')).toBe('2026-06-01 12:34:56.78')
		expect(pgTimestamp('2026-06-01T12:34:56.000Z')).toBe('2026-06-01 12:34:56')
	})

	it('deletes a row that other tables reference', async () => {
		const deleted = await adapter.deleteRows('demo-hr-004', 'employees', 'id', [1])
		expect(deleted).toMatchObject({ ok: true, data: { affected_rows: 1 } })

		const orphans = await query(
			'SELECT count(*)::int AS count FROM employees WHERE manager_id = 1',
			'demo-hr-004'
		)
		expect(orphans.rows).toEqual([{ count: 0 }])

		const counts = `SELECT
			(SELECT count(*)::int FROM orders) AS orders,
			(SELECT count(*)::int FROM order_items) AS items,
			(SELECT count(*)::int FROM transactions WHERE customer_id IS NULL) AS unlinked`
		const before = (await query(counts)).rows[0]
		const [row] = (await query('SELECT * FROM customers WHERE id = 1')).rows

		const customer = await adapter.deleteRows(SHOP, 'customers', 'id', [1])
		expect(customer).toMatchObject({ ok: true, data: { affected_rows: 1 } })
		const orders = await query(
			'SELECT count(*)::int AS count FROM orders WHERE customer_id = 1'
		)
		expect(orders.rows).toEqual([{ count: 0 }])
		expect((await query(counts)).rows[0]).not.toEqual(before)

		const undone = await adapter.insertRows(SHOP, 'customers', [row as Record<string, never>])
		expect(undone).toMatchObject({ ok: true })
		expect((await query(counts)).rows[0]).toEqual(before)

		await query('CREATE SCHEMA other; CREATE TABLE other.notes (id int PRIMARY KEY)')
		await query('INSERT INTO other.notes VALUES (1)')
		const note = await adapter.deleteRows(SHOP, 'other.notes', 'id', [1])
		expect(note).toMatchObject({ ok: true, data: { affected_rows: 1 } })
	})
})
