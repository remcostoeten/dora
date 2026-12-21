import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUndo, useUndoStore } from '@studio/core/undo'
import type { CellMutation, Mutation } from '@studio/core/undo'
import { toast } from '@studio/shared/ui/notifier'

const writes = vi.hoisted(() => ({
	updateCell: vi.fn(),
	updateCells: vi.fn(),
	insertRows: vi.fn(),
	deleteRows: vi.fn()
}))

vi.mock('@studio/core/data-provider', () => ({
	useDataMutation: () => ({
		updateCell: { mutateAsync: writes.updateCell },
		updateCells: { mutateAsync: writes.updateCells },
		insertRows: { mutateAsync: writes.insertRows },
		deleteRows: { mutateAsync: writes.deleteRows }
	})
}))

function createEdit(previousValue: string, newValue: string): CellMutation {
	return {
		type: 'cell',
		connectionId: 'conn',
		tableName: 'users',
		primaryKeyColumn: 'id',
		primaryKeyValue: 1,
		columnName: 'name',
		previousValue,
		newValue
	}
}

const deletion: Mutation = {
	type: 'row-delete',
	connectionId: 'conn',
	tableName: 'users',
	rows: [{ id: 1 }, { id: 2 }],
	primaryKeyColumn: 'id'
}

describe('running undo and redo', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		useUndoStore.setState({ actions: [], redoActions: [] })
	})

	it('undoes two edits when undo is pressed twice before the first answer', async () => {
		writes.updateCell.mockResolvedValue({})
		useUndoStore.getState().addAction('first', createEdit('A', 'B'))
		useUndoStore.getState().addAction('second', createEdit('B', 'C'))
		const { result } = renderHook(() => useUndo())

		await act(async () => {
			await Promise.all([result.current.undoLatest(), result.current.undoLatest()])
		})

		expect(writes.updateCell.mock.calls.map(([call]) => call.newValue)).toEqual(['B', 'A'])
		expect(useUndoStore.getState().actions).toEqual([])
		expect(useUndoStore.getState().redoActions).toHaveLength(2)
	})

	it('undoes an edit that was still being saved when undo was pressed', async () => {
		writes.updateCell.mockResolvedValue({})
		useUndoStore.getState().addAction('first', createEdit('A', 'B'))
		const { result } = renderHook(() =>
			useUndo({
				waitForWrites: async () => {
					useUndoStore.getState().addAction('second', createEdit('B', 'C'))
				}
			})
		)

		await act(() => result.current.undoLatest())

		expect(writes.updateCell).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ newValue: 'B' })
		)
	})

	it('offers no undo for a redone delete that found fewer rows', async () => {
		writes.deleteRows.mockResolvedValue({ success: true, affected_rows: 1, message: null })
		useUndoStore.getState().addRedoAction('Deleted 2 rows', deletion)
		const onPartialDelete = vi.fn()
		const { result } = renderHook(() => useUndo({ onPartialDelete }))

		await act(() => result.current.redoLatest())

		expect(onPartialDelete).toHaveBeenCalledExactlyOnceWith(1, 2)
		expect(useUndoStore.getState().actions).toEqual([])
		expect(useUndoStore.getState().redoActions).toEqual([])
	})

	it('says why an undo failed and keeps it for another try', async () => {
		const showError = vi.spyOn(toast, 'error')
		writes.insertRows.mockRejectedValue(new Error('duplicate key value'))
		useUndoStore.getState().addAction('Deleted 2 rows', deletion)
		const { result } = renderHook(() => useUndo())

		await act(() => result.current.undoLatest())

		expect(showError).toHaveBeenCalledWith('Failed to undo', {
			description: 'duplicate key value'
		})
		expect(useUndoStore.getState().actions).toHaveLength(1)
	})
})
