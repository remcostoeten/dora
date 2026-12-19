import { describe, expect, it } from 'vitest'
import { PRODUCTS } from '../../mock-data/tables/products'
import { CUSTOMERS } from '../../mock-data/tables/customers'
import type { QueryResult } from '../../types'
import { createPgliteAdapter, pgTimestamp } from './adapter'
import { isDemoDatabaseReady, openDemoDatabase } from './database'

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

	it('prints snapshot timestamps the way Postgres does', () => {
		expect(pgTimestamp('2026-06-01T12:34:56.780Z')).toBe('2026-06-01 12:34:56.78')
		expect(pgTimestamp('2026-06-01T12:34:56.000Z')).toBe('2026-06-01 12:34:56')
	})
})
