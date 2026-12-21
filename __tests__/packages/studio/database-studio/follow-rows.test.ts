import { describe, expect, it } from 'vitest'
import {
	followCellSelection,
	followRows,
	followRowSelection
} from '@studio/features/database-studio/utils/follow-rows'
import { paintRows, rekeyRows } from '@studio/shared/utils/row-identity'

const rows = [{ id: 1 }, { id: 2 }, { id: 3 }]

describe('followRows', () => {
	it('finds rows that moved and drops the ones that are gone', () => {
		const follow = followRows(rows, [{ id: 3 }, { id: 1 }, { id: 9 }], 'id')
		if (!follow) throw new Error('rows moved')
		expect(followRowSelection(new Set([0, 1, 2]), follow)).toEqual(new Set([1, 0]))
		expect(followCellSelection(new Set(['2:4', '1:4']), follow)).toEqual(new Set(['0:4']))
	})

	it('reports nothing while rows stay in place, also when one gets a new key', () => {
		expect(followRows(rows, [...rows, { id: 4 }], 'id')).toBeNull()
		const staged = paintRows(rows, 'id', new Map([[2, { id: 7 }]]))
		expect(followRows(rows, staged, 'id')).toBeNull()
		const saved = rekeyRows(staged, 'id', new Map([[2, 7]]))
		expect(followRows(staged, saved, 'id')).toBeNull()
		expect(followRows(staged, paintRows(saved, 'id', new Map([[7, { n: 1 }]])), 'id')).toBeNull()
	})
})
