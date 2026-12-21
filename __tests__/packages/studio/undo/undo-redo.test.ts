import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCellUpdates, paintMutation, pickUndoTarget, useUndoStore } from '@studio/core/undo'
import type { CellMutation, Mutation } from '@studio/core/undo'

const cellMutation: CellMutation = {
	type: 'cell',
	connectionId: 'conn',
	tableName: 'users',
	primaryKeyColumn: 'id',
	primaryKeyValue: 1,
	columnName: 'name',
	previousValue: 'Ada',
	newValue: 'Grace'
}

describe('pickUndoTarget', function () {
	it('targets staged edits in dry mode and committed mutations otherwise', function () {
		expect(pickUndoTarget(true)).toBe('staged')
		expect(pickUndoTarget(false)).toBe('committed')
	})
})

describe('getCellUpdates', function () {
	it('writes the old value on undo and the new one on redo', function () {
		expect(getCellUpdates(cellMutation, 'undo')).toEqual([
			{ primaryKeyValue: 1, columnName: 'name', newValue: 'Ada' }
		])
		expect(getCellUpdates(cellMutation, 'redo')).toEqual([
			{ primaryKeyValue: 1, columnName: 'name', newValue: 'Grace' }
		])
	})

	it('finds a row under the key it has now when the batch changed that key', function () {
		const batch = {
			type: 'batch-cell' as const,
			connectionId: 'conn',
			tableName: 'users',
			primaryKeyColumn: 'id',
			cells: [
				{ primaryKeyValue: 1, columnName: 'name', previousValue: 'a', newValue: 'b' },
				{ primaryKeyValue: 1, columnName: 'id', previousValue: 1, newValue: 5 }
			]
		}
		expect(getCellUpdates(batch, 'undo')).toEqual([
			{ primaryKeyValue: 5, columnName: 'name', newValue: 'a' },
			{ primaryKeyValue: 5, columnName: 'id', newValue: 1 }
		])
	})
})

describe('paintMutation', function () {
	const deletion: Mutation = {
		type: 'row-delete',
		connectionId: 'conn',
		tableName: 'users',
		rows: [{ id: 2 }],
		primaryKeyColumn: 'id'
	}

	it('brings a deleted row back on undo and takes it away on redo', function () {
		const shown = { columns: [], rows: [{ id: 1 }], totalCount: 1, executionTime: 0 }
		const undone = paintMutation(shown, deletion, 'undo')
		expect(undone).toMatchObject({ rows: [{ id: 1 }, { id: 2 }], totalCount: 2 })
		expect(paintMutation(undone, deletion, 'redo')).toEqual(shown)
	})
})

describe('undo store redo stack', function () {
	beforeEach(function () {
		vi.useFakeTimers()
		useUndoStore.setState({ actions: [], redoActions: [] })
	})

	afterEach(function () {
		vi.useRealTimers()
	})

	it('clears redo on a new mutation but keeps it when a redo is put back', function () {
		const store = useUndoStore.getState()
		store.addRedoAction('Set name to Grace', cellMutation)
		store.addAction('redo put back', cellMutation, { keepRedo: true })
		expect(useUndoStore.getState().redoActions).toHaveLength(1)

		store.addAction('a new edit', cellMutation)
		expect(useUndoStore.getState().redoActions).toHaveLength(0)
	})

	it('expires a redo entry after the undo window', function () {
		const store = useUndoStore.getState()
		store.addRedoAction('Set name to Grace', cellMutation)
		expect(useUndoStore.getState().getLatestRedoAction()?.description).toBe('Set name to Grace')

		vi.advanceTimersByTime(store.timeoutDuration + 1)
		expect(useUndoStore.getState().getLatestRedoAction()).toBeUndefined()
	})
})
