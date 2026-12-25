import { CUSTOMERS } from './customers'
import { PRODUCTS } from './products'
import { createSampleValues, money } from './utils'

const { random, randomFrom, randomDate } = createSampleValues('orders')

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']
const ADDRESSES = [
	'123 Main Street, Apt 4B',
	'456 Oak Avenue, Suite 100',
	'789 Pine Road',
	'321 Elm Boulevard',
	'654 Maple Lane',
	'987 Cedar Court',
	'147 Birch Way',
	'258 Willow Drive',
	'369 Spruce Circle',
	'741 Ash Street'
]

type Order = Record<string, unknown>
type OrderItem = Record<string, unknown>

function generateOrders(count: number): { orders: Order[]; items: OrderItem[] } {
	const orders: Order[] = []
	const items: OrderItem[] = []
	let itemId = 1

	for (let id = 1; id <= count; id++) {
		const customer = randomFrom(CUSTOMERS)
		const usedProducts = new Set<unknown>()
		const lineCount = 1 + Math.floor(random() * 4)
		let totalCents = 0

		while (usedProducts.size < lineCount) {
			const product = randomFrom(PRODUCTS)
			if (usedProducts.has(product.id)) continue
			usedProducts.add(product.id)

			const quantity = 1 + Math.floor(random() * 3)
			const unitPrice = product.price as string
			totalCents += Math.round(Number(unitPrice) * 100) * quantity
			items.push({
				id: itemId++,
				order_id: id,
				product_id: product.id,
				quantity,
				unit_price: unitPrice
			})
		}

		orders.push({
			id,
			customer_id: customer.id,
			total: money(totalCents / 100),
			status: randomFrom(ORDER_STATUSES),
			shipping_address:
				randomFrom(ADDRESSES) + ', ' + customer.city + ', ' + customer.country,
			created_at: randomDate(90)
		})
	}

	return { orders, items }
}

const GENERATED = generateOrders(100)

export const ORDERS = GENERATED.orders
export const ORDER_ITEMS = GENERATED.items
