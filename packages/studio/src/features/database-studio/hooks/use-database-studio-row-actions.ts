import { useCallback } from 'react'
import type { PendingEdit } from '@studio/core/pending-edits'
import type { MutationResult } from '@studio/lib/bindings'
import { getDatabaseKey } from '@studio/shared/utils/row-identity'
import {
	buildDuplicateRow,
	canDuplicateWithoutInput,
	createDefaultValues,
	sendRowCopies
} from '../utils/studio-data'
import type { TableData } from '../types'
import { findSinglePrimaryKey } from '../utils/primary-key'
import { useTableWrites } from './use-table-writes'

type EditingRowState = {
	primaryKeyColumn: string
	primaryKeyValue: unknown
	originalRow: Record<string, unknown>
} | null

type Args = {
	activeConnectionId?: string
	tableId: string | null
	tableRefName: string | null
	tableData: TableData | null
	/** Identifies the page, sort and filters on screen. */
	viewSignature?: string
	getEditsForTable: (tableId: string) => PendingEdit[]
	settingsConfirmBeforeDelete: boolean
	deleteRows: { mutateAsync: (payload: Record<string, unknown>) => Promise<MutationResult> }
	insertRows: { mutateAsync: Function }
	duplicateRows: { mutateAsync: Function }
	onLoadTableData: () => void
	trackRowDeletion: (
		connectionId: string,
		tableName: string,
		rows: Record<string, unknown>[],
		primaryKeyColumn?: string
	) => string | null
	/** Tells the user that some of the rows were already gone. */
	notifyPartialDelete: (deletedCount: number, requestedCount: number) => void
	setTableData: React.Dispatch<React.SetStateAction<TableData | null>>
	setSelectedRows: React.Dispatch<React.SetStateAction<Set<number>>>
	setShowDeleteConfirmDialog: React.Dispatch<React.SetStateAction<boolean>>
	setPendingSingleDeleteRow: React.Dispatch<
		React.SetStateAction<{
			row: Record<string, unknown>
			primaryKeyColumn: string
			primaryKeyValue: unknown
		} | null>
	>
	setDraftRow: React.Dispatch<React.SetStateAction<Record<string, unknown> | null>>
	setDraftInsertIndex: React.Dispatch<React.SetStateAction<number | null>>
	setEditingRowState: React.Dispatch<React.SetStateAction<EditingRowState>>
	setDuplicateInitialData: React.Dispatch<
		React.SetStateAction<Record<string, unknown> | undefined>
	>
	setAddDialogMode: React.Dispatch<React.SetStateAction<'add' | 'duplicate' | 'edit'>>
	setShowAddDialog: React.Dispatch<React.SetStateAction<boolean>>
	setSelectedRowForDetail: React.Dispatch<React.SetStateAction<Record<string, unknown> | null>>
	setShowRowDetail: React.Dispatch<React.SetStateAction<boolean>>
	notifyMissingPrimaryKey: (actionLabel: string) => void
	notifyPrimaryKeyNotGenerated: (actionLabel: string) => void
	notifyActionFailure: (title: string, error: unknown) => void
	/** Snapshots the current rows so the inserted ones can be highlighted. */
	onRowsAdded: () => void
}

export function useDatabaseStudioRowActions(args: Args) {
	const {
		activeConnectionId,
		tableId,
		tableRefName,
		tableData,
		viewSignature,
		getEditsForTable,
		settingsConfirmBeforeDelete,
		deleteRows,
		insertRows,
		duplicateRows,
		onLoadTableData,
		trackRowDeletion,
		notifyPartialDelete,
		setTableData,
		setSelectedRows,
		setShowDeleteConfirmDialog,
		setPendingSingleDeleteRow,
		setDraftRow,
		setDraftInsertIndex,
		setEditingRowState,
		setDuplicateInitialData,
		setAddDialogMode,
		setShowAddDialog,
		setSelectedRowForDetail,
		setShowRowDetail,
		notifyMissingPrimaryKey,
		notifyPrimaryKeyNotGenerated,
		notifyActionFailure,
		onRowsAdded
	} = args

	const { openTable } = useTableWrites({
		activeConnectionId,
		tableRefName,
		viewSignature,
		setTableData,
		loadTableData: onLoadTableData
	})

	const deleteGridRows = useCallback(
		async function deleteGridRows(rows: Record<string, unknown>[]) {
			if (!activeConnectionId || !tableId || !tableRefName || !tableData) return
			if (rows.length === 0) return
			const primaryKeyColumn = findSinglePrimaryKey(tableData.columns)?.name
			if (!primaryKeyColumn) {
				notifyMissingPrimaryKey('delete rows')
				return
			}

			const stagedValues = new Map<unknown, Record<string, unknown>>()
			for (const edit of getEditsForTable(tableId)) {
				const values = stagedValues.get(edit.primaryKeyValue) ?? {}
				stagedValues.set(edit.primaryKeyValue, values)
				values[edit.columnName] = edit.oldValue
			}
			const storedRows = rows.map((row) => ({
				...row,
				...stagedValues.get(getDatabaseKey(row, primaryKeyColumn))
			}))

			const table = openTable(activeConnectionId, tableRefName)
			setSelectedRows(new Set())
			const outcome = await table.deleteRows({
				primaryKeyColumn,
				shownRows: tableData.rows,
				rows,
				send: (primaryKeyValues) =>
					deleteRows.mutateAsync({
						connectionId: activeConnectionId,
						tableName: tableRefName,
						primaryKeyColumn,
						primaryKeyValues
					})
			})

			if (outcome.status === 'failed') {
				notifyActionFailure('Failed to delete rows', outcome.error)
			}
			if (outcome.status !== 'saved') return
			const deletedCount = outcome.result.affected_rows
			if (deletedCount === rows.length) {
				trackRowDeletion(
					activeConnectionId,
					tableRefName,
					storedRows.map((row, index) => ({ ...row, ...outcome.confirmed[index] })),
					primaryKeyColumn
				)
			} else {
				notifyPartialDelete(deletedCount, rows.length)
			}
			table.reload()
		},
		[
			activeConnectionId,
			deleteRows,
			getEditsForTable,
			notifyActionFailure,
			notifyMissingPrimaryKey,
			notifyPartialDelete,
			openTable,
			setSelectedRows,
			tableData,
			tableId,
			tableRefName,
			trackRowDeletion
		]
	)

	const deleteRowIndexes = useCallback(
		function deleteRowIndexes(rowIndexes: number[]) {
			if (!tableData) return
			const rows = rowIndexes.map((rowIndex) => tableData.rows[rowIndex])
			void deleteGridRows(rows.filter((row) => row !== undefined))
		},
		[deleteGridRows, tableData]
	)

	const duplicateRowIndexes = useCallback(
		async function duplicateRowIndexes(rowIndexes: number[]) {
			if (!activeConnectionId || !tableId || !tableRefName || !tableData) return
			if (!canDuplicateWithoutInput(tableData.columns)) {
				notifyPrimaryKeyNotGenerated('duplicate rows')
				return
			}

			const copies = rowIndexes.map(function (targetRowIndex) {
				return buildDuplicateRow(tableData.rows[targetRowIndex], tableData.columns)
			})
			if (copies.length === 0) return

			// Optimistically show the copies right away (mirrors the delete path);
			// the reload afterwards swaps in the authoritative rows with their
			// server-generated primary keys, or shows what a failed copy left behind.
			const table = openTable(activeConnectionId, tableRefName)
			onRowsAdded()
			table.addRows(copies)
			setSelectedRows(new Set())
			try {
				await table.track(
					sendRowCopies({
						connectionId: activeConnectionId,
						tableName: tableRefName,
						tableData,
						rowIndexes,
						duplicateRows,
						insertRows
					})
				)
			} catch (error) {
				table.removeAddedRows(copies)
				notifyActionFailure('Failed to duplicate rows', error)
			}
			table.reload()
		},
		[
			activeConnectionId,
			duplicateRows,
			insertRows,
			notifyActionFailure,
			notifyPrimaryKeyNotGenerated,
			onRowsAdded,
			openTable,
			setSelectedRows,
			tableData,
			tableId,
			tableRefName
		]
	)

	async function handleRowAction(
		action: string,
		row: Record<string, unknown>,
		rowIndex: number,
		batchIndexes?: number[]
	) {
		if (!tableId || !activeConnectionId || !tableData) return

		if (action === 'view') {
			setSelectedRowForDetail(row)
			setShowRowDetail(true)
			return
		}

		const primaryKeyColumn = findSinglePrimaryKey(tableData.columns)
		if (!primaryKeyColumn) {
			notifyMissingPrimaryKey('perform this row action')
			return
		}
		const effectiveRowIndexes =
			batchIndexes && batchIndexes.length > 1 ? batchIndexes : [rowIndex]
		const isBatchAction = effectiveRowIndexes.length > 1

		switch (action) {
			case 'delete':
				if (settingsConfirmBeforeDelete && !isBatchAction) {
					setPendingSingleDeleteRow({
						row,
						primaryKeyColumn: primaryKeyColumn.name,
						primaryKeyValue: getDatabaseKey(row, primaryKeyColumn.name)
					})
					setShowDeleteConfirmDialog(true)
					return
				}

				if (settingsConfirmBeforeDelete && isBatchAction) {
					setPendingSingleDeleteRow(null)
					setSelectedRows(new Set(effectiveRowIndexes))
					setShowDeleteConfirmDialog(true)
					return
				}

				deleteRowIndexes(effectiveRowIndexes)
				break
			case 'edit':
				setDuplicateInitialData(row)
				setEditingRowState({
					primaryKeyColumn: primaryKeyColumn.name,
					primaryKeyValue: getDatabaseKey(row, primaryKeyColumn.name),
					originalRow: row
				})
				setAddDialogMode('edit')
				setShowAddDialog(true)
				break
			case 'duplicate': {
				if (canDuplicateWithoutInput(tableData.columns)) {
					void duplicateRowIndexes(effectiveRowIndexes)
					break
				}

				if (isBatchAction) {
					notifyPrimaryKeyNotGenerated('duplicate rows')
					break
				}

				// The key is the user's to supply, so the copy goes into a draft row
				// they complete instead of an insert that would collide.
				const defaults = createDefaultValues(tableData.columns)
				setDraftRow({ ...defaults, ...buildDuplicateRow(row, tableData.columns) })
				setDraftInsertIndex(rowIndex + 1)
				break
			}
			default:
				break
		}
	}

	return {
		deleteGridRows,
		deleteRowIndexes,
		duplicateRowIndexes,
		handleRowAction
	}
}
