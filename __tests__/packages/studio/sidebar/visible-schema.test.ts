import { describe, expect, it } from 'vitest'
import {
	listSchemaNames,
	listSidebarTables,
	resolveVisibleSchema,
	tablesInSchema
} from '@studio/features/sidebar/visible-schema'
import type { DatabaseSchema } from '@studio/lib/bindings'

function schemaOf(schemas: string[], tables: string[]): DatabaseSchema {
	return {
		schemas,
		unique_columns: [],
		tables: tables.map((id) => {
			const [schema, name] = id.split('.')
			return { schema, name, columns: [] }
		})
	}
}

const shop = schemaOf(['sales', 'audit', 'public'], ['audit.log', 'public.users', 'sales.users'])

describe('visible schema', () => {
	it('opens on the main schema, then follows the choice', () => {
		expect(resolveVisibleSchema(shop, undefined)).toBe('public')
		expect(resolveVisibleSchema(shop, 'sales')).toBe('sales')
		expect(tablesInSchema(shop, 'sales').map((table) => table.schema)).toEqual(['sales'])
	})

	it('falls back when the chosen schema is gone after a refresh', () => {
		expect(resolveVisibleSchema(schemaOf(['public', 'audit'], ['public.users']), 'sales')).toBe(
			'public'
		)
	})

	it('opens on a schema that has tables when the main one is empty', () => {
		const schema = schemaOf(['dbo', 'sales', 'app'], ['sales.orders'])
		expect(resolveVisibleSchema(schema, undefined)).toBe('sales')
	})

	it('skips a main schema that only holds internal tables', () => {
		for (const internal of ['_prisma_migrations', 'spatial_ref_sys']) {
			const schema = schemaOf(['app', 'public'], ['app.orders', `public.${internal}`])
			expect(resolveVisibleSchema(schema, undefined)).toBe('app')
		}
	})

	it('lists every schema when that was chosen', () => {
		expect(resolveVisibleSchema(shop, null)).toBeNull()
		expect(listSidebarTables(shop, null, '').map((table) => table.schemaName)).toEqual([
			'audit',
			'public',
			'sales'
		])
	})

	it('searches every schema and names the ones that are not visible', () => {
		const rows = (search: string) =>
			listSidebarTables(shop, 'public', search).map((table) => [table.id, table.schemaName])
		expect(rows(' ')).toEqual([['public.users', undefined]])
		expect(rows('USER')).toEqual([
			['public.users', undefined],
			['sales.users', 'sales']
		])
		const single = schemaOf(['shop'], ['shop.users'])
		expect(listSidebarTables(single, null, 'users')[0].schemaName).toBeUndefined()
	})

	it('shows every table when there is nothing to choose between', () => {
		const sqlite = schemaOf([], ['.users', '.orders'])
		expect(resolveVisibleSchema(sqlite, undefined)).toBeNull()
		expect(tablesInSchema(sqlite, null)).toHaveLength(2)
		const mysql = schemaOf(['shop'], ['shop.users'])
		expect(resolveVisibleSchema(mysql, 'other')).toBeNull()
		expect(tablesInSchema(mysql, null)).toHaveLength(1)
	})

	it('keeps tables reachable when their schema is missing from the list', () => {
		expect(listSchemaNames(schemaOf(['main'], ['main.a', 'extra.b']))).toEqual([
			'extra',
			'main'
		])
	})
})
