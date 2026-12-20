import { describe, expect, it } from 'vitest'
import { buildTableInfoQueries } from '@studio/features/sidebar/table-info-queries'
import type { ColumnInfo } from '@studio/lib/bindings'

function column(name: string, dataType: string): ColumnInfo {
	return {
		name,
		data_type: dataType,
		is_nullable: true,
		default_value: null,
		is_primary_key: false
	}
}

describe('buildTableInfoQueries', () => {
	it('targets the schema and table separately', () => {
		const queries = buildTableInfoQueries({ schema: 'public', name: 'users', columns: [] })
		expect(queries.size).toContain(`pg_table_size('"public"."users"')`)
		expect(queries.stats).toContain("schemaname = 'public'")
		expect(queries.stats).toContain("relname = 'users'")
		expect(queries.dateRange).toBeNull()
	})

	it('escapes quotes in identifiers and in the literals around them', () => {
		const queries = buildTableInfoQueries({
			schema: "o'brien",
			name: 'we"ird',
			columns: [column('at"day', 'timestamp')]
		})
		expect(queries.size).toContain(`'"o''brien"."we""ird"'`)
		expect(queries.stats).toContain("schemaname = 'o''brien'")
		expect(queries.dateRange).toBe(
			`SELECT MIN("at""day") as first_date, MAX("at""day") as last_date FROM "o'brien"."we""ird"`
		)
	})
})
