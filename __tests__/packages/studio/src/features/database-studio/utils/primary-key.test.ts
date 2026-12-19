import { describe, expect, it } from 'vitest'
import type { ColumnDefinition } from '@studio/features/database-studio/types'
import { findSinglePrimaryKey } from '@studio/features/database-studio/utils/primary-key'

function column(name: string, primaryKey: boolean) {
	return { name, type: 'integer', nullable: false, primaryKey } as ColumnDefinition
}

describe('findSinglePrimaryKey', function () {
	it('returns the only primary key column', function () {
		expect(findSinglePrimaryKey([column('id', true), column('name', false)])?.name).toBe('id')
	})

	it('refuses a composite key so a write cannot match several rows', function () {
		expect(findSinglePrimaryKey([column('user_id', true), column('role_id', true)])).toBe(
			undefined
		)
	})

	it('returns undefined without a primary key', function () {
		expect(findSinglePrimaryKey([column('name', false)])).toBe(undefined)
	})
})
