import { useRef, type Dispatch, type SetStateAction } from 'react'
import { RowChangedError } from '@studio/core/data-provider'
import type { CellWriteOutcome, ReadyCell } from '@studio/core/data-provider/row-write-queue'
import { createEditKey } from '@studio/core/pending-edits/pending-edits-store'
import {
	applyStagedPatches,
	getRevertPatches,
	getStagedPatches,
	type PendingEdit,
	type StagedCellPatch,
	type StagedEntry
} from '@studio/core/pending-edits/staged-history'
import { getDatabaseKey } from '@studio/shared/utils/row-identity'
import { areValuesEqual } from '@studio/shared/utils/value-equality'
import { resolveCellChanges, type RequestedCellEdit } from '../utils/cell-changes'
import { normalizeValueForInsert } from '../utils/studio-data'
import type { TableData } from '../types'
import type { SaveFeedbackState } from '../utils/edit-readiness'
import { findSinglePrimaryKey } from '../utils/primary-key'
import { useTableWrites, type OpenTable } from './use-table-writes'

type FailedEdit = { edit: PendingEdit; reason: unknown }

type SavedCell = {
	primaryKeyValue: unknown
	columnName: string
	previousValue: unknown
	newValue: unknown
}

function toSavedCell(
	outcome: Extract<CellWriteOutcome, { status: 'saved' }>,
	columnName: string,
	newValue: unknown
): SavedCell {
	return {
		primaryKeyValue: outcome.key,
		columnName,
		previousValue: outcome.previous,
		newValue
	}
}

function getErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

// Names the rows and columns that failed so the toast points at something the
// user can act on, instead of a bare "failed to apply changes".
function describeFailedEdits(failed: FailedEdit[]): string {
	return failed
		.map(function ({ edit, reason }) {
			const cell = `${edit.primaryKeyColumn}=${String(edit.primaryKeyValue)} · ${edit.columnName}`
			return `${cell}: ${getErrorMessage(reason)}`
		})
		.join('\n')
}

type Args = {
	activeConnectionId?: string
	tableId: string | null
	tableRefName: string | null
	tableData: TableData | null
	isDryEditMode: boolean
	pendingEdits: Map<string, PendingEdit>
	getEditsForTable: (tableId: string) => PendingEdit[]
	hasEdits: (tableId: string) => boolean
	addEdit: (tableId: string, edit: PendingEdit) => void
	addEdits: (tableId: string, edits: PendingEdit[]) => void
	settleEdits: (tableId: string, applied: PendingEdit[]) => void
	revertEdits: (tableId: string, keys: string[]) => void
	clearEdits: (tableId: string) => void
	undoStagedEdit: (tableId: string) => StagedEntry | null
	redoStagedEdit: (tableId: string) => StagedEntry | null
	updateCell: { mutateAsync: Function }
	updateCells: { mutateAsync: Function }
	setTableData: Dispatch<SetStateAction<TableData | null>>
	setIsApplyingEdits: (value: boolean) => void
	loadTableData: () => void
	trackCellMutation: (
		connectionId: string,
		tableName: string | null,
		primaryKeyColumn: string,
		primaryKeyValue: unknown,
		columnName: string,
		previousValue: unknown,
		newValue: unknown
	) => void
	trackBatchCellMutation: (
		connectionId: string,
		tableName: string | null,
		primaryKeyColumn: string,
		cells: SavedCell[]
	) => void
	notifyMissingPrimaryKey: (actionLabel: string) => void
	notifyActionFailure: (title: string, error: unknown) => void
	onSaveStatusChange?: (status: SaveFeedbackState) => void
	onStagedEditsApplied?: (total: number, failed: number) => void
}

/** Saves of one table that overlap, reported together once the last one is answered. */
type SaveGroup = { pending: number; saved: number; failure: string | null }

export function useDatabaseStudioEdits(args: Args) {
	const {
		activeConnectionId,
		tableId,
		tableRefName,
		tableData,
		isDryEditMode,
		pendingEdits,
		getEditsForTable,
		addEdit,
		addEdits,
		settleEdits,
		revertEdits,
		clearEdits,
		undoStagedEdit,
		redoStagedEdit,
		updateCell,
		updateCells,
		setTableData,
		setIsApplyingEdits,
		loadTableData,
		trackCellMutation,
		trackBatchCellMutation,
		notifyMissingPrimaryKey,
		notifyActionFailure,
		onSaveStatusChange,
		onStagedEditsApplied
	} = args

	const { openTable } = useTableWrites({
		activeConnectionId,
		tableRefName,
		setTableData,
		loadTableData
	})
	const saveGroupsRef = useRef(new Map<string, SaveGroup>())
	const submittedEditsRef = useRef(new Set<PendingEdit>())

	function sendCell(primaryKeyColumn: string, cell: ReadyCell) {
		return updateCell.mutateAsync({
			connectionId: activeConnectionId,
			tableName: tableRefName,
			primaryKeyColumn,
			primaryKeyValue: cell.key,
			columnName: cell.column,
			newValue: cell.value
		})
	}

	/** Returns the function that reports how this save ended. */
	function reportSaving(table: OpenTable, count: number) {
		const groups = saveGroupsRef.current
		const group = groups.get(table.id) ?? { pending: 0, saved: 0, failure: null }
		groups.set(table.id, group)
		group.pending += 1
		onSaveStatusChange?.({ state: 'saving', count })

		return function reportSaved(saved: number, failure: string | null) {
			group.pending -= 1
			group.saved += saved
			group.failure = failure ?? group.failure
			if (group.pending > 0) return
			groups.delete(table.id)
			if (!table.isShown()) return
			if (group.failure !== null) {
				onSaveStatusChange?.({ state: 'failed', message: group.failure })
			} else if (group.saved > 0) {
				onSaveStatusChange?.({ state: 'saved', count: group.saved })
			} else {
				onSaveStatusChange?.({ state: 'idle' })
			}
		}
	}

	async function handleCellEdit(rowIndex: number, columnName: string, newValue: unknown) {
		if (!tableId || !tableRefName || !activeConnectionId || !tableData) return

		const row = tableData.rows[rowIndex]
		if (!row) return

		const editedColumn = tableData.columns.find(function (c) {
			return c.name === columnName
		})
		const normalizedNewValue = editedColumn
			? normalizeValueForInsert(editedColumn, newValue)
			: newValue

		if (areValuesEqual(row[columnName], normalizedNewValue)) return

		const primaryKeyColumn = findSinglePrimaryKey(tableData.columns)?.name
		if (!primaryKeyColumn) {
			notifyMissingPrimaryKey('edit cell')
			return
		}
		const primaryKeyValue = getDatabaseKey(row, primaryKeyColumn)

		if (isDryEditMode) {
			const key = createEditKey(tableId, primaryKeyValue, columnName)
			const existingEdit = pendingEdits.get(key)
			const oldValue = existingEdit ? existingEdit.oldValue : row[columnName]
			const edit = { primaryKeyColumn, primaryKeyValue, columnName, oldValue }

			if (areValuesEqual(oldValue, normalizedNewValue)) revertEdits(tableId, [key])
			else addEdit(tableId, { ...edit, newValue: normalizedNewValue })
			paintStagedPatches([
				{ primaryKeyColumn, primaryKeyValue, columnName, value: normalizedNewValue }
			])
			return
		}

		const table = openTable(activeConnectionId, tableRefName)
		const reportSaved = reportSaving(table, 1)
		const [outcome] = await table.saveCells({
			primaryKeyColumn,
			cells: [
				{
					key: primaryKeyValue,
					column: columnName,
					previous: row[columnName],
					value: normalizedNewValue
				}
			],
			send: (cells) =>
				Promise.allSettled(cells.map((cell) => sendCell(primaryKeyColumn, cell)))
		})

		if (outcome.status === 'failed') {
			reportSaved(0, getErrorMessage(outcome.error))
			notifyActionFailure('Failed to update cell', outcome.error)
			if (outcome.error instanceof RowChangedError) table.reload()
			return
		}
		reportSaved(outcome.status === 'saved' ? 1 : 0, null)
		if (outcome.status !== 'saved') return
		trackCellMutation(
			activeConnectionId,
			tableRefName,
			primaryKeyColumn,
			outcome.key,
			columnName,
			outcome.previous,
			normalizedNewValue
		)
	}

	function paintStagedPatches(patches: StagedCellPatch[]) {
		setTableData(function (prev) {
			if (!prev) return prev
			const rows = applyStagedPatches(prev.rows, patches)
			return rows === prev.rows ? prev : { ...prev, rows }
		})
	}

	function handleUndoStaged(): boolean {
		if (!tableId) return false
		const entry = undoStagedEdit(tableId)
		if (!entry) return false
		paintStagedPatches(getStagedPatches(entry, 'undo'))
		return true
	}

	function handleRedoStaged(): boolean {
		if (!tableId) return false
		const entry = redoStagedEdit(tableId)
		if (!entry) return false
		paintStagedPatches(getStagedPatches(entry, 'redo'))
		return true
	}

	function handleRevertStaged(rowIndex: number, columnName: string | null): number {
		if (!tableId || !tableData) return 0
		const row = tableData.rows[rowIndex]
		const primaryKeyColumn = findSinglePrimaryKey(tableData.columns)
		if (!row || !primaryKeyColumn) return 0

		const columnNames = columnName
			? [columnName]
			: tableData.columns.map(function (column) {
					return column.name
				})
		const keys: string[] = []
		const reverted: PendingEdit[] = []
		for (const name of columnNames) {
			const primaryKeyValue = getDatabaseKey(row, primaryKeyColumn.name)
			const key = createEditKey(tableId, primaryKeyValue, name)
			const edit = pendingEdits.get(key)
			if (!edit) continue
			keys.push(key)
			reverted.push(edit)
		}
		if (keys.length === 0) return 0

		revertEdits(tableId, keys)
		paintStagedPatches(getRevertPatches(reverted))
		return keys.length
	}

	async function handleApplyPendingEdits() {
		if (!activeConnectionId || !tableId || !tableRefName) return

		const submitted = submittedEditsRef.current
		const waiting = getEditsForTable(tableId).filter((edit) => !submitted.has(edit))
		if (waiting.length === 0) return
		const { primaryKeyColumn } = waiting[0]
		// A key edit comes last, because the other edits of its row still use the old key.
		const keyEdits = waiting.filter((edit) => edit.columnName === primaryKeyColumn)
		const edits = [
			...waiting.filter((edit) => edit.columnName !== primaryKeyColumn),
			...keyEdits
		]
		for (const edit of edits) submitted.add(edit)

		const stagedTableId = tableId
		function readStagedEdits() {
			return new Map(
				getEditsForTable(stagedTableId).map((edit) => [
					createEditKey(stagedTableId, edit.primaryKeyValue, edit.columnName),
					edit
				])
			)
		}

		const table = openTable(activeConnectionId, tableRefName)
		const reportSaved = reportSaving(table, edits.length)
		setIsApplyingEdits(true)
		const outcomes = await table.saveCells({
			primaryKeyColumn,
			cells: edits.map((edit) => ({
				key: edit.primaryKeyValue,
				column: edit.columnName,
				previous: edit.oldValue,
				value: edit.newValue
			})),
			selectPaint: (cells) => {
				const staged = readStagedEdits()
				return cells.filter((cell) => {
					const edit = staged.get(createEditKey(stagedTableId, cell.key, cell.column))
					return !edit || submitted.has(edit)
				})
			},
			send: async (cells) => {
				const others = cells.filter((cell) => cell.column !== primaryKeyColumn)
				const results = await Promise.allSettled(
					others.map((cell) => sendCell(primaryKeyColumn, cell))
				)
				for (const cell of cells.slice(others.length)) {
					const [result] = await Promise.allSettled([sendCell(primaryKeyColumn, cell)])
					results.push(result)
				}
				return results
			}
		})

		const applied: PendingEdit[] = []
		const saved: SavedCell[] = []
		const failed: FailedEdit[] = []
		outcomes.forEach((outcome, index) => {
			const edit = edits[index]
			submitted.delete(edit)
			if (outcome.status === 'failed') failed.push({ edit, reason: outcome.error })
			if (outcome.status !== 'saved') return
			applied.push(edit)
			saved.push(toSavedCell(outcome, edit.columnName, edit.newValue))
		})

		settleEdits(tableId, applied)
		// An edit reverted while it was being saved shows its old value, but the database took it.
		const nextKeys = new Map(
			applied
				.filter((edit) => edit.columnName === primaryKeyColumn)
				.map((edit) => [edit.primaryKeyValue, edit.newValue])
		)
		const staged = readStagedEdits()
		table.paintCells(
			primaryKeyColumn,
			applied
				.map((edit) => ({
					key: nextKeys.has(edit.primaryKeyValue)
						? nextKeys.get(edit.primaryKeyValue)
						: edit.primaryKeyValue,
					column: edit.columnName,
					value: edit.newValue
				}))
				.filter((cell) => !staged.has(createEditKey(stagedTableId, cell.key, cell.column)))
		)
		if (submitted.size === 0) setIsApplyingEdits(false)
		onStagedEditsApplied?.(edits.length, edits.length - applied.length)

		if (saved.length > 0) {
			trackBatchCellMutation(activeConnectionId, tableRefName, primaryKeyColumn, saved)
		}
		if (failed.length === 0) {
			reportSaved(applied.length, null)
			return
		}
		const failureDetail = describeFailedEdits(failed)
		reportSaved(applied.length, failureDetail)
		notifyActionFailure(
			`Failed to apply ${failed.length} of ${edits.length} change(s)`,
			new Error(failureDetail)
		)
		if (failed.some(({ reason }) => reason instanceof RowChangedError)) table.reload()
	}

	function handleDiscardPendingEdits() {
		if (!tableId) return
		clearEdits(tableId)
		onSaveStatusChange?.({ state: 'idle' })
		loadTableData()
	}

	async function handleCellsEdit(edits: RequestedCellEdit[]): Promise<boolean> {
		if (!tableId || !tableRefName || !activeConnectionId || !tableData) return false

		const primaryKeyColumn = findSinglePrimaryKey(tableData.columns)
		if (!primaryKeyColumn) {
			notifyMissingPrimaryKey('edit cells')
			return false
		}

		const primaryKeyColumnName = primaryKeyColumn.name
		const changes = resolveCellChanges(edits, tableData, primaryKeyColumnName)
		if (changes.length === 0) return true

		if (isDryEditMode) {
			const staged: PendingEdit[] = []
			const backToOriginal: string[] = []
			const patches: StagedCellPatch[] = []
			for (const change of changes) {
				const key = createEditKey(tableId, change.primaryKeyValue, change.columnName)
				const existing = pendingEdits.get(key)
				const oldValue = existing ? existing.oldValue : change.previousValue
				patches.push({
					primaryKeyColumn: primaryKeyColumnName,
					primaryKeyValue: change.primaryKeyValue,
					columnName: change.columnName,
					value: change.newValue
				})
				if (areValuesEqual(oldValue, change.newValue)) {
					backToOriginal.push(key)
					continue
				}
				staged.push({
					primaryKeyColumn: primaryKeyColumnName,
					primaryKeyValue: change.primaryKeyValue,
					columnName: change.columnName,
					oldValue,
					newValue: change.newValue
				})
			}
			if (backToOriginal.length > 0) revertEdits(tableId, backToOriginal)
			if (staged.length > 0) addEdits(tableId, staged)
			paintStagedPatches(patches)
			return true
		}

		const table = openTable(activeConnectionId, tableRefName)
		const reportSaved = reportSaving(table, changes.length)
		const outcomes = await table.saveCells({
			primaryKeyColumn: primaryKeyColumnName,
			cells: changes.map((change) => ({
				key: change.primaryKeyValue,
				column: change.columnName,
				previous: change.previousValue,
				value: change.newValue
			})),
			send: async (cells) => {
				const [result] = await Promise.allSettled([
					updateCells.mutateAsync({
						connectionId: activeConnectionId,
						tableName: tableRefName,
						primaryKeyColumn: primaryKeyColumnName,
						cells: cells.map((cell) => ({
							primaryKeyValue: cell.key,
							columnName: cell.column,
							newValue: cell.value
						}))
					})
				])
				return cells.map(() => result)
			}
		})

		const errors = outcomes.flatMap((outcome) =>
			outcome.status === 'failed' ? [outcome.error] : []
		)
		if (errors.length > 0) {
			reportSaved(0, getErrorMessage(errors[0]))
			notifyActionFailure('Failed to update cells', errors[0])
			// Without a transaction part of a batch can be saved, so only the database knows.
			if (changes.length > 1 || errors[0] instanceof RowChangedError) table.reload()
			return false
		}

		const saved = outcomes.flatMap((outcome, index) =>
			outcome.status === 'saved'
				? [toSavedCell(outcome, changes[index].columnName, changes[index].newValue)]
				: []
		)
		reportSaved(saved.length, null)
		if (saved.length > 0) {
			trackBatchCellMutation(activeConnectionId, tableRefName, primaryKeyColumnName, saved)
		}
		return true
	}

	function handleBatchCellEdit(rowIndexes: number[], columnName: string, newValue: unknown) {
		return handleCellsEdit(
			rowIndexes.map(function (rowIndex) {
				return { rowIndex, columnName, value: newValue }
			})
		)
	}

	return {
		handleCellEdit,
		handleApplyPendingEdits,
		handleDiscardPendingEdits,
		handleBatchCellEdit,
		handleCellsEdit,
		handleRevertStaged,
		handleUndoStaged,
		handleRedoStaged
	}
}
