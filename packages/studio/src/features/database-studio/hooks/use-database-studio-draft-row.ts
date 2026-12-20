import { useRef } from 'react'
import { appendRows, createDefaultValues, normalizeRowForInsert } from '../utils/studio-data'
import type { RequestedCellEdit } from '../utils/cell-changes'
import type { TableData } from '../types'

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
	draftRow: Record<string, unknown> | null
	draftInsertIndex: number | null
	addDialogMode: 'add' | 'duplicate' | 'edit'
	editingRowState: EditingRowState
	/** Saves or stages the edits. Resolves to false when nothing was written. */
	onCellsEdit: (edits: RequestedCellEdit[]) => Promise<boolean>
	insertRow: { mutateAsync: Function; mutate: Function }
	onLoadTableData: () => void
	setTableData: React.Dispatch<React.SetStateAction<TableData | null>>
	setDraftRow: React.Dispatch<React.SetStateAction<Record<string, unknown> | null>>
	setDraftInsertIndex: React.Dispatch<React.SetStateAction<number | null>>
	setEditingRowState: React.Dispatch<React.SetStateAction<EditingRowState>>
	setDuplicateInitialData: React.Dispatch<
		React.SetStateAction<Record<string, unknown> | undefined>
	>
	setAddDialogMode: React.Dispatch<React.SetStateAction<'add' | 'duplicate' | 'edit'>>
	setShowAddDialog: React.Dispatch<React.SetStateAction<boolean>>
	notifyActionFailure: (title: string, error: unknown) => void
	/** Snapshots the current rows so the inserted ones can be highlighted. */
	onRowsAdded: () => void
}

export function useDatabaseStudioDraftRow(args: Args) {
	const {
		activeConnectionId,
		tableId,
		tableRefName,
		tableData,
		draftRow,
		draftInsertIndex,
		addDialogMode,
		editingRowState,
		onCellsEdit,
		insertRow,
		onLoadTableData,
		setTableData,
		setDraftRow,
		setDraftInsertIndex,
		setEditingRowState,
		setDuplicateInitialData,
		setAddDialogMode,
		setShowAddDialog,
		notifyActionFailure,
		onRowsAdded
	} = args
	const latestRef = useRef({ activeConnectionId, tableId, editingRowState })
	latestRef.current = { activeConnectionId, tableId, editingRowState }

	function handleAddRecord() {
		if (!tableData) return
		setEditingRowState(null)
		setDuplicateInitialData(undefined)
		setAddDialogMode('add')
		setDraftRow(createDefaultValues(tableData.columns))
		setDraftInsertIndex(-1)
	}

	function handleDraftChange(columnName: string, value: unknown) {
		setDraftRow(function (prev) {
			if (!prev) return prev
			return { ...prev, [columnName]: value }
		})
	}

	function handleDraftSave() {
		if (!activeConnectionId || !tableId || !draftRow || !tableData) return
		const normalizedDraftRow = normalizeRowForInsert(draftRow, tableData.columns)

		const snapshot = tableData
		onRowsAdded()
		setTableData(appendRows(tableData, [normalizedDraftRow]))
		setDraftRow(null)
		setDraftInsertIndex(null)

		insertRow.mutate(
			{
				connectionId: activeConnectionId,
				tableName: tableRefName,
				rowData: normalizedDraftRow
			},
			{
				onSuccess: function onInsertSuccess() {
					onLoadTableData()
				},
				onError: function onInsertError(error: unknown) {
					setTableData(snapshot)
					notifyActionFailure('Failed to create row', error)
					const latest = latestRef.current
					if (
						latest.activeConnectionId !== activeConnectionId ||
						latest.tableId !== tableId
					) {
						return
					}
					setDraftRow((current) => current ?? draftRow)
					setDraftInsertIndex((current) => current ?? draftInsertIndex)
				}
			}
		)
	}

	function handleDraftCancel() {
		setDraftRow(null)
		setDraftInsertIndex(null)
	}

	function closeRecordDialog() {
		setShowAddDialog(false)
		setEditingRowState(null)
		setDuplicateInitialData(undefined)
		setAddDialogMode('add')
	}

	async function saveEditedRow(
		editing: NonNullable<EditingRowState>,
		rowData: Record<string, unknown>,
		data: TableData
	) {
		const rowIndex = data.rows.findIndex(
			(row) => row[editing.primaryKeyColumn] === editing.primaryKeyValue
		)
		if (rowIndex === -1) {
			notifyActionFailure(
				'Failed to update row',
				new Error('This row is no longer in the loaded page.')
			)
			return
		}
		const keyColumns = data.columns
			.filter((column) => column.primaryKey)
			.map((column) => column.name)
		const edits = Object.entries(rowData)
			.filter(([columnName]) => !keyColumns.includes(columnName))
			.map(([columnName, value]) => ({ rowIndex, columnName, value }))
		const isSaved = edits.length === 0 || (await onCellsEdit(edits))
		if (isSaved && latestRef.current.editingRowState === editing) closeRecordDialog()
	}

	function handleAddRecordSubmit(rowData: Record<string, unknown>) {
		if (!activeConnectionId || !tableId || !tableData) return
		if (addDialogMode === 'edit' && editingRowState) {
			void saveEditedRow(editingRowState, rowData, tableData)
			return
		}

		const normalizedRowData = normalizeRowForInsert(rowData, tableData.columns)
		const snapshot = tableData
		onRowsAdded()
		setTableData(appendRows(tableData, [normalizedRowData]))

		insertRow.mutate(
			{
				connectionId: activeConnectionId,
				tableName: tableRefName,
				rowData: normalizedRowData
			},
			{
				onSuccess: function onInsertSuccess() {
					if (latestRef.current.editingRowState === null) closeRecordDialog()
					onLoadTableData()
				},
				onError: function onInsertError(error: unknown) {
					setTableData(snapshot)
					notifyActionFailure('Failed to create row', error)
				}
			}
		)
	}

	return {
		handleAddRecord,
		handleDraftChange,
		handleDraftSave,
		handleDraftCancel,
		handleAddRecordSubmit
	}
}
