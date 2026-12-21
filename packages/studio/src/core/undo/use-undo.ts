import { useCallback, useRef } from 'react'
import { toast } from '@studio/shared/ui/notifier'
import { useDataMutation } from '@studio/core/data-provider'
import { getCellUpdates, type UndoDirection } from './apply-mutation'
import {
	useUndoStore,
	Mutation,
	CellMutation,
	BatchCellMutation,
	RowDeletion,
	UndoableAction
} from './undo-store'

type UndoOptions = {
	onUndoComplete?: (mutation: Mutation) => void
	// Applied synchronously before the backend write runs so the grid reflects
	// the undo or redo instantly. The reconcile in onUndoComplete swaps in authoritative
	// data (e.g. server PKs for re-inserted rows); on failure it resyncs the grid
	// back to the true database state, discarding this optimistic patch.
	onUndoApply?: (mutation: Mutation, direction: UndoDirection) => void
}

// Deleting more rows than this keeps no undo snapshot — re-inserting that many
// rows is slow and holding their full contents in memory for the undo window
// would bloat the store. The delete still happens; it is just not undoable.
const MAX_UNDOABLE_DELETE_ROWS = 200

/**
 * @name describeBatchCellMutation
 * @description Words the undo entry for a batch of cell updates, naming NULL
 * only when every cell was set to it.
 *
 * @example
 * describeBatchCellMutation([{ newValue: null }, { newValue: null }])
 * // 'Updated 2 cells to NULL'
 */
export function describeBatchCellMutation(cells: Array<{ newValue: unknown }>): string {
	const base = `Updated ${cells.length} cell${cells.length === 1 ? '' : 's'}`
	const allNull = cells.every(function (cell) {
		return cell.newValue === null
	})
	return allNull ? `${base} to NULL` : base
}

/**
 * @name pickUndoTarget
 * @description Decides what undo and redo act on: the staged edits while dry
 * mode is on, the committed mutations otherwise.
 *
 * @example
 * pickUndoTarget(true) // 'staged'
 */
export function pickUndoTarget(isDryEditMode: boolean): 'staged' | 'committed' {
	return isDryEditMode ? 'staged' : 'committed'
}

export function useUndo(options: UndoOptions = {}) {
	// Read when an undo runs: the button in a toast outlives the view it was made in.
	const optionsRef = useRef(options)
	optionsRef.current = options
	const {
		addAction,
		addRedoAction,
		getLatestAction,
		getLatestRedoAction,
		removeAction,
		removeRedoAction,
		actions,
		redoActions,
		timeoutDuration
	} = useUndoStore()
	const { updateCell, updateCells, insertRows, deleteRows } = useDataMutation()

	const performUndo = useCallback(
		async function (mutation: Mutation): Promise<boolean> {
			const { connectionId, tableName } = mutation
			try {
				if (mutation.type === 'row-delete') {
					await insertRows.mutateAsync({ connectionId, tableName, rows: mutation.rows })
					return true
				}
				const { primaryKeyColumn } = mutation
				const cells = getCellUpdates(mutation, 'undo')
				if (mutation.type === 'cell') {
					await updateCell.mutateAsync({
						connectionId,
						tableName,
						primaryKeyColumn,
						...cells[0]
					})
				} else {
					await updateCells.mutateAsync({
						connectionId,
						tableName,
						primaryKeyColumn,
						cells
					})
				}
				return true
			} catch (error) {
				console.error('Failed to undo:', error)
				return false
			}
		},
		[updateCell, updateCells, insertRows]
	)

	const runUndo = useCallback(
		async function (mutation: Mutation): Promise<boolean> {
			optionsRef.current.onUndoApply?.(mutation, 'undo')
			const success = await performUndo(mutation)
			// Reconcile on success (authoritative data); on failure resync the grid
			// to the true DB state, discarding the optimistic patch we just applied.
			optionsRef.current.onUndoComplete?.(mutation)
			return success
		},
		[performUndo]
	)

	const undoAction = useCallback(
		async function (action: UndoableAction): Promise<boolean> {
			const success = await runUndo(action.mutation)
			if (success) {
				removeAction(action.id)
				addRedoAction(action.description, action.mutation)
			}
			return success
		},
		[addRedoAction, removeAction, runUndo]
	)

	const undoFromToast = useCallback(
		async function (actionId: string) {
			const action = useUndoStore.getState().getAction(actionId)
			if (action && !(await undoAction(action))) toast.error('Failed to undo')
		},
		[undoAction]
	)

	const undoLatest = useCallback(
		async function () {
			const latestAction = getLatestAction()
			if (!latestAction) {
				toast.info('Nothing to undo')
				return false
			}

			const success = await undoAction(latestAction)
			if (success) {
				toast.success('Undo successful', {
					description: `Reverted: ${latestAction.description}`
				})
			} else {
				toast.error('Failed to undo')
			}
			return success
		},
		[getLatestAction, undoAction]
	)

	const performRedo = useCallback(
		async function (mutation: Mutation): Promise<boolean> {
			try {
				if (mutation.type === 'cell') {
					await updateCell.mutateAsync({
						connectionId: mutation.connectionId,
						tableName: mutation.tableName,
						primaryKeyColumn: mutation.primaryKeyColumn,
						...getCellUpdates(mutation, 'redo')[0]
					})
					return true
				}
				if (mutation.type === 'batch-cell') {
					await updateCells.mutateAsync({
						connectionId: mutation.connectionId,
						tableName: mutation.tableName,
						primaryKeyColumn: mutation.primaryKeyColumn,
						cells: getCellUpdates(mutation, 'redo')
					})
					return true
				}
				const primaryKeyColumn = mutation.primaryKeyColumn
				if (!primaryKeyColumn) return false
				await deleteRows.mutateAsync({
					connectionId: mutation.connectionId,
					tableName: mutation.tableName,
					primaryKeyColumn,
					primaryKeyValues: mutation.rows.map(function (row) {
						return row[primaryKeyColumn]
					})
				})
				return true
			} catch (error) {
				console.error('Failed to redo:', error)
				return false
			}
		},
		[updateCell, updateCells, deleteRows]
	)

	const redoLatest = useCallback(
		async function () {
			const latestRedo = getLatestRedoAction()
			if (!latestRedo) {
				toast.info('Nothing to redo')
				return false
			}
			if (
				latestRedo.mutation.type === 'row-delete' &&
				!latestRedo.mutation.primaryKeyColumn
			) {
				toast.error('Cannot redo this delete', {
					description: 'The deleted rows were recorded without a primary key.'
				})
				return false
			}

			optionsRef.current.onUndoApply?.(latestRedo.mutation, 'redo')
			const success = await performRedo(latestRedo.mutation)
			optionsRef.current.onUndoComplete?.(latestRedo.mutation)
			if (success) {
				removeRedoAction(latestRedo.id)
				addAction(latestRedo.description, latestRedo.mutation, { keepRedo: true })
				toast.success('Redo successful', {
					description: `Reapplied: ${latestRedo.description}`
				})
			} else {
				toast.error('Failed to redo')
			}
			return success
		},
		[addAction, getLatestRedoAction, performRedo, removeRedoAction]
	)

	const trackCellMutation = useCallback(
		function (
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			primaryKeyValue: unknown,
			columnName: string,
			previousValue: unknown,
			newValue: unknown
		): string {
			const mutation: CellMutation = {
				type: 'cell',
				connectionId,
				tableName,
				primaryKeyColumn,
				primaryKeyValue,
				columnName,
				previousValue,
				newValue
			}

			const valueDesc = newValue === null ? 'NULL' : String(newValue)
			const description = `Set ${columnName} to ${valueDesc}`
			const actionId = addAction(description, mutation)

			toast.success(description, {
				description: `Press Ctrl+Z within ${timeoutDuration / 1000}s to undo`,
				action: {
					label: 'Undo',
					kbd: 'Ctrl+Z',
					onClick: function () {
						void undoFromToast(actionId)
					}
				},
				duration: timeoutDuration
			})

			return actionId
		},
		[addAction, undoFromToast, timeoutDuration]
	)

	const trackBatchCellMutation = useCallback(
		function (
			connectionId: string,
			tableName: string,
			primaryKeyColumn: string,
			cells: Array<{
				primaryKeyValue: unknown
				columnName: string
				previousValue: unknown
				newValue: unknown
			}>
		): string {
			const mutation: BatchCellMutation = {
				type: 'batch-cell',
				connectionId,
				tableName,
				primaryKeyColumn,
				cells
			}

			const description = describeBatchCellMutation(cells)
			const actionId = addAction(description, mutation)

			toast.success(description, {
				description: `Press Ctrl+Z within ${timeoutDuration / 1000}s to undo`,
				action: {
					label: 'Undo',
					kbd: 'Ctrl+Z',
					onClick: function () {
						void undoFromToast(actionId)
					}
				},
				duration: timeoutDuration
			})

			return actionId
		},
		[addAction, undoFromToast, timeoutDuration]
	)

	const trackRowDeletion = useCallback(
		function (
			connectionId: string,
			tableName: string,
			rows: Record<string, unknown>[],
			primaryKeyColumn?: string
		): string | null {
			if (rows.length === 0) return null

			const description = `Deleted ${rows.length} row${rows.length > 1 ? 's' : ''}`

			if (rows.length > MAX_UNDOABLE_DELETE_ROWS) {
				toast.success(description)
				return null
			}

			const mutation: RowDeletion = {
				type: 'row-delete',
				connectionId,
				tableName,
				rows,
				primaryKeyColumn
			}

			const actionId = addAction(description, mutation)

			toast.success(description, {
				description: `Press Ctrl+Z within ${timeoutDuration / 1000}s to undo`,
				action: {
					label: 'Undo',
					kbd: 'Ctrl+Z',
					onClick: function () {
						void undoFromToast(actionId)
					}
				},
				duration: timeoutDuration
			})

			return actionId
		},
		[addAction, undoFromToast, timeoutDuration]
	)

	return {
		trackCellMutation,
		trackBatchCellMutation,
		trackRowDeletion,
		undoLatest,
		redoLatest,
		hasRedoableActions: redoActions.length > 0,
		hasUndoableActions: actions.length > 0,
		undoableActionCount: actions.length
	}
}
