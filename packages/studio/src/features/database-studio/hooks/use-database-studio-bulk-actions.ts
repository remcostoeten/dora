import { useCallback } from 'react'
import { rowsToCsv } from '../utils/studio-data'
import type { FilterDescriptor, TableData } from '../types'
import { findSinglePrimaryKey } from '../utils/primary-key'

type Args = {
	tableName: string | null
	tableData: TableData | null
	selectedRows: Set<number>
	rowsForActions: Set<number>
	settingsConfirmBeforeDelete: boolean
	deleteRowIndexes: (rowIndexes: number[]) => void
	duplicateRowIndexes: (rowIndexes: number[]) => Promise<void>
	setSelectedRows: React.Dispatch<React.SetStateAction<Set<number>>>
	setSelectedCells: React.Dispatch<React.SetStateAction<Set<string>>>
	setFocusedCell: React.Dispatch<React.SetStateAction<{ row: number; col: number } | null>>
	setShowDeleteConfirmDialog: React.Dispatch<React.SetStateAction<boolean>>
	setFilters: React.Dispatch<React.SetStateAction<FilterDescriptor[]>>
	notifyMissingPrimaryKey: (actionLabel: string) => void
}

export function useDatabaseStudioBulkActions(args: Args) {
	const {
		tableName,
		tableData,
		selectedRows,
		rowsForActions,
		settingsConfirmBeforeDelete,
		deleteRowIndexes,
		duplicateRowIndexes,
		setSelectedRows,
		setSelectedCells,
		setFocusedCell,
		setShowDeleteConfirmDialog,
		setFilters,
		notifyMissingPrimaryKey
	} = args

	const handleBulkDelete = useCallback(
		function () {
			if (!tableData) return
			if (!findSinglePrimaryKey(tableData.columns)) {
				notifyMissingPrimaryKey('delete rows')
				return
			}
			if (settingsConfirmBeforeDelete) {
				setShowDeleteConfirmDialog(true)
				return
			}
			deleteRowIndexes(Array.from(rowsForActions))
		},
		[
			deleteRowIndexes,
			notifyMissingPrimaryKey,
			rowsForActions,
			setShowDeleteConfirmDialog,
			settingsConfirmBeforeDelete,
			tableData
		]
	)

	const handleBulkCopy = useCallback(
		function () {
			if (!tableData) return
			const rowsData = Array.from(rowsForActions).map((rowIndex) => tableData.rows[rowIndex])
			navigator.clipboard.writeText(JSON.stringify(rowsData, null, 2))
		},
		[rowsForActions, tableData]
	)

	const handleBulkDuplicate = useCallback(
		function () {
			void duplicateRowIndexes(Array.from(rowsForActions))
		},
		[duplicateRowIndexes, rowsForActions]
	)

	const handleExportJson = useCallback(
		function () {
			if (!tableData) return
			const rowsData = Array.from(rowsForActions).map((rowIndex) => tableData.rows[rowIndex])
			const blob = new Blob([JSON.stringify(rowsData, null, 2)], { type: 'application/json' })
			const url = URL.createObjectURL(blob)
			const a = document.createElement('a')
			a.href = url
			a.download = `${tableName || 'data'}_selected.json`
			a.click()
			URL.revokeObjectURL(url)
		},
		[rowsForActions, tableData, tableName]
	)

	const handleExportCsv = useCallback(
		function () {
			if (!tableData) return
			const rowsData = Array.from(rowsForActions).map((rowIndex) => tableData.rows[rowIndex])
			if (rowsData.length === 0) return
			const blob = new Blob([rowsToCsv(rowsData)], { type: 'text/csv' })
			const url = URL.createObjectURL(blob)
			const a = document.createElement('a')
			a.href = url
			a.download = `${tableName || 'data'}_selected.csv`
			a.click()
			URL.revokeObjectURL(url)
		},
		[rowsForActions, tableData, tableName]
	)

	const handleClearSelection = useCallback(
		function () {
			setSelectedRows(new Set())
			if (selectedRows.size === 0) {
				setFocusedCell(null)
				setSelectedCells(new Set())
			}
		},
		[selectedRows.size, setFocusedCell, setSelectedCells, setSelectedRows]
	)

	const handleFilterAdd = useCallback(
		function (filter: FilterDescriptor) {
			setFilters((prev) => [...prev, filter])
		},
		[setFilters]
	)

	return {
		handleBulkDelete,
		handleBulkCopy,
		handleBulkDuplicate,
		handleExportJson,
		handleExportCsv,
		handleClearSelection,
		handleFilterAdd
	}
}
