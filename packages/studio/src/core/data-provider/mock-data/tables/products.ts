import { createSampleValues } from './utils'

const { randomDate } = createSampleValues('products')

type Product = [name: string, category: string, price: string, stock: number]

const CATALOG: Product[] = [
	['Wireless Bluetooth Headphones', 'Audio', '149.99', 214],
	['USB-C Hub Adapter', 'Accessories', '49.99', 388],
	['Mechanical Keyboard', 'Computer Parts', '129.00', 96],
	['Gaming Mouse', 'Computer Parts', '69.50', 241],
	['4K Webcam', 'Electronics', '189.00', 57],
	['Portable SSD 4TB', 'Computer Parts', '321.50', 133],
	['Laptop Stand', 'Home Office', '45.00', 310],
	['LED Desk Lamp', 'Home Office', '39.90', 172],
	['Ergonomic Mouse Pad', 'Accessories', '19.99', 455],
	['Monitor Light Bar', 'Home Office', '79.00', 88],
	['Wireless Charger', 'Electronics', '34.99', 267],
	['Smart Power Strip', 'Electronics', '42.50', 149],
	['Noise Canceling Earbuds', 'Audio', '229.00', 74],
	['Tablet Stylus Pen', 'Accessories', '59.99', 198],
	['Cable Management Kit', 'Accessories', '24.95', 402],
	['Webcam Cover Slider', 'Accessories', '9.99', 480],
	['USB Microphone', 'Audio', '109.00', 121],
	['Laptop Cooling Pad', 'Computer Parts', '32.40', 164],
	['HDMI Cable 6ft', 'Accessories', '12.99', 499],
	['Screen Cleaner Kit', 'Accessories', '14.50', 356],
	['Desk Organizer', 'Home Office', '27.80', 221],
	['Phone Stand', 'Accessories', '18.00', 290],
	['Blue Light Glasses', 'Accessories', '29.99', 143],
	['Wrist Rest Pad', 'Home Office', '22.00', 307],
	['External Battery Pack', 'Electronics', '89.00', 61]
]

export const PRODUCTS: Record<string, unknown>[] = CATALOG.map(function (
	[name, category, price, stock],
	i
) {
	return {
		id: i + 1,
		name,
		description: 'High-quality ' + name.toLowerCase() + ' for professional and personal use.',
		price,
		stock,
		category,
		created_at: randomDate(180)
	}
})
