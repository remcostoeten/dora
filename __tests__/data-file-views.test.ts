import { viewNameForPath } from '@studio/features/connections/utils/data-file-views'
import { describe, expect, it } from 'vitest'

describe('data-file-views', function () {
	it('derives SQL-safe view names and deduplicates collisions', function () {
		const taken = new Set<string>()
		const first = viewNameForPath('/data/My Sales-2024.csv', taken)
		taken.add(first)
		const second = viewNameForPath('/other/My Sales-2024.csv', taken)
		taken.add(second)

		expect(first).toBe('my_sales_2024')
		expect(second).toBe('my_sales_2024_2')
		expect(viewNameForPath('/x/123.csv', taken)).toBe('t_123')
	})
})
