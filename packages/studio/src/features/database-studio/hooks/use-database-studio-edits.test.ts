import { renderHook, act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useDatabaseStudioEdits } from '@studio/features/database-studio/hooks/use-database-studio-edits'

type Edit = {
	primaryKeyColumn: string
	primaryKeyValue: unknown
	columnName: string
	oldValue: unknown
	newValue: unknown
}

const TABLE_ID = 'public.users'

function makeEdit(id: number, column: string, oldValue: string, newValue: string): Edit {
	return {
		primaryKeyColumn: 'id',
		primaryKeyValue: id,
		columnName: column,
		oldValue,
		newValue
	}
}

function setup(edits: Edit[], failFor: (payload: Record<string, unknown>) => boolean) {
	const settled: Edit[] = []
	const failures: { title: string; error: unknown }[] = []
	let tableData = {
		columns: [{ name: 'id', primaryKey: true }, { name: 'name' }, { name: 'email' }],
		rows: edits.map(function (edit) {
			return { id: edit.primaryKeyValue, [edit.columnName]: edit.newValue }
		})
	}

	const args = {
		activeConnectionId: 'conn-1',
		tableId: TABLE_ID,
		tableRefName: 'public.users',
		tableData,
		currentCacheKey: 'cache-key',
		isDryEditMode: true,
		pendingEdits: new Map(),
		getEditsForTable: function () {
			return edits
		},
		hasEdits: function () {
			return edits.length > 0
		},
		addEdit: vi.fn(),
		settleEdits: function (_tableId: string, applied: Edit[]) {
			settled.push(...applied)
		},
		clearEdits: vi.fn(),
		updateCell: {
			mutateAsync: function (payload: Record<string, unknown>) {
				if (failFor(payload)) return Promise.reject(new Error('constraint violation'))
				return Promise.resolve({ affected_rows: 1 })
			}
		},
		updateCells: { mutateAsync: vi.fn().mockResolvedValue(null) },
		setTableData: function (updater: unknown) {
			tableData =
				typeof updater === 'function'
					? (updater as (p: unknown) => typeof tableData)(tableData)
					: (updater as typeof tableData)
		},
		setIsApplyingEdits: vi.fn(),
		loadTableData: vi.fn(),
		trackCellMutation: vi.fn(),
		trackBatchCellMutation: vi.fn(),
		notifyMissingPrimaryKey: vi.fn(),
		notifyActionFailure: function (title: string, error: unknown) {
			failures.push({ title, error })
		}
	}

	const { result } = renderHook(() => useDatabaseStudioEdits(args as never))
	return {
		result,
		settled,
		failures,
		getTableData: function () {
			return tableData
		}
	}
}

describe('handleApplyPendingEdits partial failure', function () {
	it('keeps only the failed edit pending', async function () {
		const edits = [
			makeEdit(1, 'name', 'a', 'A'),
			makeEdit(2, 'name', 'b', 'B'),
			makeEdit(3, 'name', 'c', 'C')
		]
		const ctx = setup(edits, function (payload) {
			return payload.primaryKeyValue === 2
		})

		await act(async function () {
			await ctx.result.current.handleApplyPendingEdits()
		})

		expect(ctx.settled).toEqual([edits[0], edits[2]])
	})

	it('names the failing row and column in the error', async function () {
		const edits = [makeEdit(1, 'name', 'a', 'A'), makeEdit(2, 'email', 'b', 'B')]
		const ctx = setup(edits, function (payload) {
			return payload.primaryKeyValue === 2
		})

		await act(async function () {
			await ctx.result.current.handleApplyPendingEdits()
		})

		expect(ctx.failures).toHaveLength(1)
		expect(ctx.failures[0].title).toBe('Failed to apply 1 of 2 change(s)')
		expect(String(ctx.failures[0].error)).toContain('id=2')
		expect(String(ctx.failures[0].error)).toContain('email')
		expect(String(ctx.failures[0].error)).toContain('constraint violation')
	})

	it('reverts the failed cell on screen to its pre-edit value', async function () {
		const edits = [makeEdit(1, 'name', 'a', 'A'), makeEdit(2, 'name', 'b', 'B')]
		const ctx = setup(edits, function (payload) {
			return payload.primaryKeyValue === 2
		})

		await act(async function () {
			await ctx.result.current.handleApplyPendingEdits()
		})

		const rows = ctx.getTableData().rows
		expect(
			rows.find(function (r) {
				return r.id === 2
			})?.name
		).toBe('b')
		expect(
			rows.find(function (r) {
				return r.id === 1
			})?.name
		).toBe('A')
	})

	it('settles every edit in one go when all succeed', async function () {
		const edits = [makeEdit(1, 'name', 'a', 'A'), makeEdit(2, 'name', 'b', 'B')]
		const ctx = setup(edits, function () {
			return false
		})

		await act(async function () {
			await ctx.result.current.handleApplyPendingEdits()
		})

		expect(ctx.settled).toEqual(edits)
		expect(ctx.failures).toEqual([])
	})
})
