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
	/** Resolves once the writes on their way are saved or rolled back, so the last one can be undone. */
	waitForWrites?: () => Promise<void>
	/** A redone delete found fewer rows than it deleted the first time. */
	onPartialDelete?: (deletedCount: number, requestedCount: number) => void
}

// Deleting more rows than this keeps no undo snapshot — re-inserting that many
// rows is slow and holding their full contents in memory for the undo window
// would bloat the store. The delete still happens; it is just not undoable.
const MAX_UNDOABLE_DELETE_ROWS = 200

let lastRun: Promise<unknown> = Promise.resolve()

/** Runs undo and redo one at a time, so a quick second press works on the next action. */
function runInTurn(task: () => Promise<boolean>): Promise<boolean> {
	const run = lastRun.then(task)
	lastRun = run.catch(() => undefined)
	return run
}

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
		restoreAction,
		restoreRedoAction,
		actions,
		redoActions,
		timeoutDuration
	} = useUndoStore()
	const { updateCell, updateCells, insertRows, deleteRows } = useDataMutation()

	const performUndo = useCallback(
		async function (mutation: Mutation): Promise<void> {
			const { connectionId, tableName } = mutation
			if (mutation.type === 'row-delete') {
				await insertRows.mutateAsync({ connectionId, tableName, rows: mutation.rows })
				return
			}
			const target = {
				connectionId,
				tableName,
				primaryKeyColumn: mutation.primaryKeyColumn
			}
			const cells = getCellUpdates(mutation, 'undo')
			if (mutation.type === 'cell') await updateCell.mutateAsync({ ...target, ...cells[0] })
			else await updateCells.mutateAsync({ ...target, cells })
		},
		[updateCell, updateCells, insertRows]
	)

	/** Returns why the write failed, or null. */
	const run = useCallback(async function (
		mutation: Mutation,
		direction: UndoDirection,
		write: () => Promise<void>
	): Promise<string | null> {
		optionsRef.current.onUndoApply?.(mutation, direction)
		try {
			await write()
			return null
		} catch (error) {
			console.error(`Failed to ${direction}:`, error)
			return error instanceof Error ? error.message : String(error)
		} finally {
			// Swaps in what the database holds, also when the write failed or was saved in part.
			optionsRef.current.onUndoComplete?.(mutation)
		}
	}, [])

	const undoAction = useCallback(
		async function (action: UndoableAction): Promise<boolean> {
			removeAction(action.id)
			const failure = await run(action.mutation, 'undo', () => performUndo(action.mutation))
			if (failure !== null) {
				restoreAction(action)
				toast.error('Failed to undo', { description: failure })
				return false
			}
			addRedoAction(action.description, action.mutation)
			return true
		},
		[addRedoAction, performUndo, removeAction, restoreAction, run]
	)

	const undoFromToast = useCallback(
		function (actionId: string) {
			return runInTurn(async () => {
				const action = useUndoStore.getState().getAction(actionId)
				return action ? undoAction(action) : false
			})
		},
		[undoAction]
	)

	const undoLatest = useCallback(
		function () {
			return runInTurn(async () => {
				await optionsRef.current.waitForWrites?.()
				const latestAction = getLatestAction()
				if (!latestAction) {
					toast.info('Nothing to undo')
					return false
				}
				const isUndone = await undoAction(latestAction)
				if (isUndone) {
					toast.success('Undo successful', {
						description: `Reverted: ${latestAction.description}`
					})
				}
				return isUndone
			})
		},
		[getLatestAction, undoAction]
	)

	/** Returns how many rows a redone delete did not find. */
	const performRedo = useCallback(
		async function (mutation: Mutation): Promise<number> {
			const { connectionId, tableName, primaryKeyColumn } = mutation
			if (!primaryKeyColumn) throw new Error('The deleted rows have no primary key.')
			const target = { connectionId, tableName, primaryKeyColumn }
			if (mutation.type === 'row-delete') {
				const keys = mutation.rows.map((row) => row[primaryKeyColumn])
				const outcome = await deleteRows.mutateAsync({ ...target, primaryKeyValues: keys })
				return Math.max(0, keys.length - outcome.affected_rows)
			}
			const cells = getCellUpdates(mutation, 'redo')
			if (mutation.type === 'cell') await updateCell.mutateAsync({ ...target, ...cells[0] })
			else await updateCells.mutateAsync({ ...target, cells })
			return 0
		},
		[updateCell, updateCells, deleteRows]
	)

	const redoLatest = useCallback(
		function () {
			return runInTurn(async () => {
				await optionsRef.current.waitForWrites?.()
				const latestRedo = getLatestRedoAction()
				if (!latestRedo) {
					toast.info('Nothing to redo')
					return false
				}
				const { mutation, description } = latestRedo
				if (mutation.type === 'row-delete' && !mutation.primaryKeyColumn) {
					toast.error('Cannot redo this delete', {
						description: 'The deleted rows were recorded without a primary key.'
					})
					return false
				}

				removeRedoAction(latestRedo.id)
				let missing = 0
				const failure = await run(mutation, 'redo', async () => {
					missing = await performRedo(mutation)
				})
				if (failure !== null) {
					restoreRedoAction(latestRedo)
					toast.error('Failed to redo', { description: failure })
					return false
				}
				if (missing > 0 && mutation.type === 'row-delete') {
					const requested = mutation.rows.length
					optionsRef.current.onPartialDelete?.(requested - missing, requested)
					return false
				}
				addAction(description, mutation, { keepRedo: true })
				toast.success('Redo successful', { description: `Reapplied: ${description}` })
				return true
			})
		},
		[addAction, getLatestRedoAction, performRedo, removeRedoAction, restoreRedoAction, run]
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
