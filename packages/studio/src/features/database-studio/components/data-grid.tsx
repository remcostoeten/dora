import React, {
	memo,
	useState,
	useRef,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useCallback
} from 'react'
import {
	formatShortcut,
	formatShortcutList,
	toShortcutList,
	useShortcut,
	useEffectiveShortcuts,
	type ShortcutName
} from '@studio/core/shortcuts'
import { useSettings } from '@studio/core/settings'
import {
	useStableCallback,
	useStableOptionalCallback
} from '@studio/shared/hooks/use-stable-callback'
import { Lock, Pencil, X } from 'lucide-react'
import { cn } from '@studio/shared/utils/cn'
import { noop } from '@studio/shared/utils/noop'
import { ColumnDefinition, SortDescriptor, FilterDescriptor } from '../types'
import { getTableEditReadiness } from '../utils/edit-readiness'
import { followCell, followRows } from '../utils/follow-rows'
import { NoColumnsState } from './data-grid/empty-states'
import { GoToCellPrompt } from './data-grid/go-to-cell-prompt'
import { GridCheatSheetDialog } from './data-grid/grid-cheat-sheet-dialog'
import { VirtualizedGridBody, type GridBodyHandle } from './data-grid/grid-body'
import {
	GridContextMenu,
	useGridContextMenu,
	type MenuShortcutHints
} from './data-grid/grid-context-menu'
import {
	describeSetNullRefusal,
	planSetNull,
	type CellEdit,
	type GridNotice,
	type StagedAction
} from './data-grid/grid-edits'
import { isDataGridEvent } from './data-grid/grid-events'
import { GridHeader } from './data-grid/grid-header'
import { getVisibleRowCount } from './data-grid/grid-navigation'
import { getCellId, getCellKey, getCellsInRectangle, getHeaderCellId } from './data-grid/selection'
import { CellPosition, ContextMenuState } from './data-grid/types'
import { useCellEditing } from './data-grid/use-cell-editing'
import { useCellSelection } from './data-grid/use-cell-selection'
import { useContextMenuReporting } from './data-grid/use-context-menu-reporting'
import { useFocusedCell } from './data-grid/use-focused-cell'
import { useGridAnnouncer, type GridLiveMessage } from './data-grid/use-grid-announcer'
import { useGridKeyboard } from './data-grid/use-grid-keyboard'
import { useRightDragScroll } from './data-grid/use-right-drag-scroll'
import { useRowSelection } from './data-grid/use-row-selection'
import {
	DEFAULT_COLUMN_WIDTH,
	MIN_COLUMN_WIDTH,
	useColumnResize
} from './data-grid/use-column-resize'
import { BlobAction } from './cell-context-menu'
import { RowAction } from './row-context-menu'
import { ScrollHint } from './scroll-hint'
import { ROW_HEIGHT } from './data-grid/use-row-virtualizer'
import { readWorkspaceState, writeWorkspaceState } from '@studio/core/workspace-state'

export type { ContextMenuState }

type Props = {
	columns: ColumnDefinition[]
	/** Identifies rows, also when the user hid this column. Defaults to the key among the shown columns. */
	primaryKeyColumn?: string
	rows: Record<string, unknown>[]
	selectedRows: Set<number>
	onRowSelect: (rowIndex: number, checked: boolean) => void
	onRowsSelect?: (rowIndices: number[], checked: boolean) => void
	onSelectAll: (checked: boolean) => void
	sort?: SortDescriptor
	onSortChange?: (sort: SortDescriptor | undefined) => void
	onFilterAdd?: (filter: FilterDescriptor) => void
	onBlobAction?: (
		action: BlobAction,
		column: ColumnDefinition,
		row: Record<string, unknown>
	) => void
	onCellEdit?: (rowIndex: number, columnName: string, newValue: unknown) => void
	onDeleteSelectedRows?: () => void
	onFocusActionBar?: () => void
	onBatchCellEdit?: (rowIndexes: number[], columnName: string, newValue: unknown) => void
	onRowAction?: (
		action: RowAction,
		row: Record<string, unknown>,
		rowIndex: number,
		batchIndexes?: number[]
	) => void
	/** Whether the source allows mutating rows; hides edit/delete menu items when false. */
	canEditRows?: boolean
	tableName?: string
	selectedCells?: Set<string>
	onCellSelectionChange?: (cells: Set<string>) => void
	initialFocusedCell?: { row: number; col: number } | null
	onFocusedCellChange?: (cell: { row: number; col: number } | null) => void
	onContextMenuChange?: (ctx: ContextMenuState) => void
	draftRow?: Record<string, unknown> | null
	onDraftChange?: (columnName: string, value: unknown) => void
	onDraftSave?: () => void
	onDraftCancel?: () => void
	pendingEdits?: Set<string>
	/** Row indexes inserted moments ago, tinted until the highlight times out. */
	highlightedRows?: ReadonlySet<number>
	draftInsertIndex?: number | null
	onFKNavigate?: (
		referencedTable: string,
		referencedColumn: string,
		value: unknown,
		schema?: string
	) => void
	workspaceStateKey?: string
	rowNumberOffset?: number
	totalRowCount?: number
	onRequestRow?: (absoluteRowIndex: number, colIndex: number) => void
	onPageChange?: (direction: 'next' | 'prev') => void
	onCellsEdit?: (edits: CellEdit[]) => void
	onInsertRow?: (rowIndex: number, position: 'above' | 'below') => void
	onNotify?: (notice: GridNotice) => void
	onStagedAction?: (action: StagedAction) => void
	onRevertStaged?: (rowIndex: number, columnName: string | null) => void
	onHideColumn?: (columnName: string) => void
	onFilterColumn?: (columnName: string) => void
	liveMessage?: GridLiveMessage
	/** Reason inline editing is blocked, surfaced before the user tries to type. */
	readOnlyReason?: string | null
	/** True when edits are staged in dry-edit mode instead of saved immediately. */
	isDryEditMode?: boolean
	hasActiveFilters?: boolean
	onClearFilters?: () => void
	onAddRecord?: () => void
	onGoToFirstPage?: () => void
}

const EDIT_HINT_STORAGE_KEY = 'dora:grid-edit-hint-dismissed'

function readEditHintDismissed(): boolean {
	try {
		return (
			typeof sessionStorage !== 'undefined' &&
			sessionStorage.getItem(EDIT_HINT_STORAGE_KEY) === '1'
		)
	} catch {
		return false
	}
}

function writeEditHintDismissed() {
	try {
		if (typeof sessionStorage !== 'undefined') {
			sessionStorage.setItem(EDIT_HINT_STORAGE_KEY, '1')
		}
	} catch {
		noop()
	}
}

const HEADER_HEIGHT = 36
const VIRTUALIZE_THRESHOLD = 100

export const DataGrid = memo(function DataGrid({
	columns,
	primaryKeyColumn: primaryKeyColumnProp,
	rows,
	selectedRows,
	onRowSelect: onRowSelectProp,
	onRowsSelect: onRowsSelectProp,
	onSelectAll: onSelectAllProp,
	sort,
	onSortChange,
	onFilterAdd,
	onBlobAction,
	onCellEdit: onCellEditProp,
	onDeleteSelectedRows,
	onFocusActionBar,
	onBatchCellEdit,
	onRowAction,
	canEditRows = true,
	tableName,
	selectedCells: externalSelectedCells,
	onCellSelectionChange,
	initialFocusedCell,
	onFocusedCellChange,
	onContextMenuChange,
	draftRow,
	onDraftChange,
	onDraftSave,
	onDraftCancel,
	pendingEdits,
	highlightedRows,
	draftInsertIndex,
	onFKNavigate: onFKNavigateProp,
	workspaceStateKey = 'data-grid',
	rowNumberOffset = 0,
	totalRowCount,
	onRequestRow,
	onPageChange,
	onCellsEdit: onCellsEditProp,
	onInsertRow,
	onNotify: onNotifyProp,
	onStagedAction,
	onRevertStaged,
	onHideColumn,
	onFilterColumn,
	liveMessage,
	readOnlyReason,
	isDryEditMode = false,
	hasActiveFilters,
	onClearFilters,
	onAddRecord,
	onGoToFirstPage
}: Props) {
	const lastClickedRowRef = useRef<number | null>(null)
	const gridId = `data-grid-${useId().replace(/:/g, '')}`
	const instructionsId = `${gridId}-instructions`

	// The studio recreates these handlers on every render; pinning them here is
	// what lets the memoized rows skip re-rendering when only the shell moved.
	const onRowSelect = useStableCallback(onRowSelectProp)
	const onRowsSelect = useStableOptionalCallback(onRowsSelectProp)
	const onSelectAll = useStableCallback(onSelectAllProp)
	const onCellEdit = useStableOptionalCallback(onCellEditProp)
	const onFKNavigate = useStableOptionalCallback(onFKNavigateProp)
	const onCellsEdit = useStableOptionalCallback(onCellsEditProp)
	const onNotify = useStableOptionalCallback(onNotifyProp)

	const { settings } = useSettings()
	const masked = settings.privacyMaskData

	const {
		resizingColumn,
		getColumnWidth,
		handleResizeStart,
		handleResizeDoubleClick,
		autoFitColumn,
		resizeColumnBy
	} = useColumnResize(workspaceStateKey)

	const allSelected = rows.length > 0 && selectedRows.size === rows.length
	const someSelected = selectedRows.size > 0 && selectedRows.size < rows.length

	const { focusedCell, setFocusedCell } = useFocusedCell(initialFocusedCell, onFocusedCellChange)

	const gridRef = useRef<HTMLTableElement>(null)
	const scrollContainerRef = useRef<HTMLDivElement | null>(null)
	const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
	const attachScrollContainer = useCallback((node: HTMLDivElement | null) => {
		scrollContainerRef.current = node
		setScrollElement(node)
	}, [])
	const scrollStateKey = `${workspaceStateKey}:scroll-position`

	const pendingScrollRef = useRef<{ key: string; top: number; left: number } | null>(null)
	const scrollFrameRef = useRef(0)

	const flushScrollPosition = useCallback(() => {
		scrollFrameRef.current = 0
		const pending = pendingScrollRef.current
		if (!pending) return
		pendingScrollRef.current = null
		writeWorkspaceState(pending.key, { top: pending.top, left: pending.left })
	}, [])

	const handleScroll = useCallback(
		(event: React.UIEvent<HTMLDivElement>) => {
			pendingScrollRef.current = {
				key: scrollStateKey,
				top: event.currentTarget.scrollTop,
				left: event.currentTarget.scrollLeft
			}
			if (!scrollFrameRef.current) {
				scrollFrameRef.current = window.requestAnimationFrame(flushScrollPosition)
			}
		},
		[scrollStateKey, flushScrollPosition]
	)

	useLayoutEffect(() => {
		const container = scrollContainerRef.current
		if (container) {
			const position = readWorkspaceState(scrollStateKey, { top: 0, left: 0 })
			container.scrollTop = position.top
			container.scrollLeft = position.left
		}
		return () => {
			if (scrollFrameRef.current) window.cancelAnimationFrame(scrollFrameRef.current)
			flushScrollPosition()
		}
	}, [scrollStateKey, flushScrollPosition])

	const { selectedCellsSet, selectedCellsByRow, updateCellSelection } = useCellSelection(
		externalSelectedCells,
		onCellSelectionChange
	)

	const primaryKeyColumnName = useMemo(() => {
		return columns.find(function (c) {
			return c.primaryKey
		})?.name
	}, [columns])
	const [anchorCell, setAnchorCell] = useState<CellPosition | null>(null)
	const [isHeaderFocusRequested, setHeaderFocused] = useState(false)
	const isHeaderFocused = isHeaderFocusRequested && focusedCell !== null
	const [isDragging, setIsDragging] = useState(false)
	const [dragStart, setDragStart] = useState<CellPosition | null>(null)

	const { hasRightDraggedRef, isRightDragging, handleRightDragStart } =
		useRightDragScroll(scrollContainerRef)

	const bodyHandleRef = useRef<GridBodyHandle>(null)

	const effectiveReadOnlyReason = useMemo(() => {
		if (readOnlyReason !== undefined) return readOnlyReason
		return getTableEditReadiness({
			columns,
			canEditRows: canEditRows && Boolean(onCellEdit),
			masked
		}).reason
	}, [readOnlyReason, columns, canEditRows, onCellEdit, masked])

	const handleReadOnlyAttempt = useCallback(
		function (reason: string) {
			onNotify?.({ level: 'info', message: reason })
		},
		[onNotify]
	)

	const [editHintDismissed, setEditHintDismissed] = useState(readEditHintDismissed)
	const [readOnlyHintDismissedKey, setReadOnlyHintDismissedKey] = useState<string | null>(null)

	const dismissEditHint = useCallback(function () {
		setEditHintDismissed(true)
		writeEditHintDismissed()
	}, [])

	const shortcuts = useEffectiveShortcuts()
	const {
		editingCell,
		editValue,
		setEditValue,
		attachEditInput,
		closeEditor,
		followEditedRow,
		handleCellDoubleClick,
		handleSaveEdit,
		handleSelectCommit,
		handleEditBlur,
		handleEditKeyDown,
		commitFillSelection
	} = useCellEditing({
		columns,
		gridRef,
		onBatchCellEdit,
		onCellEdit,
		readOnlyReason: effectiveReadOnlyReason,
		onReadOnlyAttempt: handleReadOnlyAttempt,
		onEditLost: handleReadOnlyAttempt,
		rows,
		selectedCellsSet,
		setAnchorCell,
		setFocusedCell,
		updateCellSelection
	})

	useEffect(
		function markEditHintSeenOnEdit() {
			if (editingCell && !editHintDismissed) {
				dismissEditHint()
			}
		},
		[editingCell, editHintDismissed, dismissEditHint]
	)

	const { handleCellContextMenuChange, handleRowContextMenuChange, handleContextMenuCapture } =
		useContextMenuReporting(onContextMenuChange)

	const handleCellMouseDown = useCallback(
		function (e: React.MouseEvent, rowIndex: number, colIndex: number) {
			if (e.button !== 0) return
			if (
				editingCell?.rowIndex === rowIndex &&
				editingCell.columnName === columns[colIndex]?.name
			) {
				return
			}
			if (editingCell) {
				// Clicking another cell while editing – commit the in-flight edit
				// then fall through so the new cell gets focused.
				handleSaveEdit()
			}

			// Simplified logic: Just set focus and let event bubble to row for selection
			const cellPos: CellPosition = { row: rowIndex, col: colIndex }
			setHeaderFocused(false)
			setFocusedCell(cellPos)
			setAnchorCell(cellPos)
		},
		[columns, editingCell, handleSaveEdit, setFocusedCell]
	)

	const rowSelection = useRowSelection({
		lastClickedRowRef,
		onRowSelect,
		onRowsSelect,
		onSelectAll,
		selectedRows
	})
	const handleRowClick = useStableCallback(rowSelection.handleRowClick)
	const ensureRowSelectionForContextMenu = rowSelection.ensureRowSelectionForContextMenu

	const contextMenu = useGridContextMenu({
		gridRef,
		onCellOpenChange: handleCellContextMenuChange,
		onRowOpenChange: handleRowContextMenuChange,
		ensureRowSelection: ensureRowSelectionForContextMenu
	})
	const { followTarget } = contextMenu

	const shownRowsRef = useRef({ tableKey: workspaceStateKey, rows })
	const followedFocusRef = useRef<CellPosition | null>(null)
	const isEditingRef = useRef(false)
	isEditingRef.current = editingCell !== null
	const rowKeyColumn = primaryKeyColumnProp ?? primaryKeyColumnName
	useLayoutEffect(
		function followMovedRows() {
			const shown = shownRowsRef.current
			shownRowsRef.current = { tableKey: workspaceStateKey, rows }
			if (shown.tableKey !== workspaceStateKey) {
				closeEditor()
				setAnchorCell(null)
				lastClickedRowRef.current = null
				return
			}
			const follow = rowKeyColumn ? followRows(shown.rows, rows, rowKeyColumn) : null
			if (!follow) return
			followEditedRow(follow)
			followTarget(follow)
			setAnchorCell((cell) => followCell(cell, follow))
			setDragStart((cell) => followCell(cell, follow))
			if (lastClickedRowRef.current !== null)
				lastClickedRowRef.current = follow(lastClickedRowRef.current)
			const movedFocus = followCell(focusedCell, follow)
			followedFocusRef.current = movedFocus === focusedCell ? null : movedFocus
		},
		[
			closeEditor,
			focusedCell,
			followEditedRow,
			followTarget,
			rowKeyColumn,
			rows,
			workspaceStateKey
		]
	)

	useEffect(
		function keepFocusedCellInView() {
			if (!focusedCell || !gridRef.current) return
			const followed = followedFocusRef.current
			if (followed?.row === focusedCell.row && followed.col === focusedCell.col) {
				followedFocusRef.current = null
				// A reload moved the focused row. The user may be reading elsewhere, unless they are typing.
				if (!isEditingRef.current) return
			}
			const targetCell = gridRef.current.querySelector(
				`[data-cell-key="${focusedCell.row}:${focusedCell.col}"]`
			) as HTMLElement | null
			if (targetCell) {
				targetCell.scrollIntoView({
					block: 'nearest',
					inline: 'nearest'
				})
				return
			}
			if (rows.length > VIRTUALIZE_THRESHOLD) {
				bodyHandleRef.current?.scrollToIndex(focusedCell.row)
				window.requestAnimationFrame(function () {
					const mountedCell = gridRef.current?.querySelector(
						`[data-cell-key="${focusedCell.row}:${focusedCell.col}"]`
					) as HTMLElement | null
					mountedCell?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
				})
			}
		},
		[focusedCell, rows.length]
	)

	const handleCellMouseEnter = useCallback(
		function (rowIndex: number, colIndex: number) {
			if (!isDragging || !dragStart) return

			const cellPos: CellPosition = { row: rowIndex, col: colIndex }
			const rangeCells = getCellsInRectangle(dragStart, cellPos)
			updateCellSelection(rangeCells)
		},
		[isDragging, dragStart, updateCellSelection]
	)

	useEffect(
		function () {
			if (!isDragging) return

			function handleMouseUp() {
				setIsDragging(false)
				setDragStart(null)
			}

			document.addEventListener('mouseup', handleMouseUp)
			return function () {
				document.removeEventListener('mouseup', handleMouseUp)
			}
		},
		[isDragging]
	)

	const $ = useShortcut()

	$.bind(shortcuts.selectAll.combo)
		.in('data-grid')
		.except(['typing', isDataGridEvent])
		.on(
			function () {
				onSelectAll(!allSelected)
			},
			{ description: shortcuts.selectAll.description }
		)

	const handleSort = useStableCallback(function handleSort(columnName: string) {
		if (!onSortChange) return

		if (sort?.column === columnName) {
			if (sort.direction === 'asc') {
				onSortChange({ column: columnName, direction: 'desc' })
			} else {
				onSortChange(undefined)
			}
		} else {
			onSortChange({ column: columnName, direction: 'asc' })
		}
	})

	const [isGoToOpen, setIsGoToOpen] = useState(false)

	const openGoToPrompt = useCallback(() => setIsGoToOpen(true), [])

	const closeGoToPrompt = useCallback((restoreGridFocus: boolean) => {
		setIsGoToOpen(false)
		if (restoreGridFocus) gridRef.current?.focus()
	}, [])

	const getPageSize = useCallback(() => {
		return getVisibleRowCount(
			scrollContainerRef.current?.clientHeight ?? 0,
			ROW_HEIGHT,
			HEADER_HEIGHT
		)
	}, [])

	function focusCell(cell: CellPosition) {
		setFocusedCell(cell)
		setAnchorCell(cell)
		lastClickedRowRef.current = cell.row
		updateCellSelection(new Set([getCellKey(cell.row, cell.col)]))
	}

	const applyCellEdits = useMemo(() => {
		if (onCellsEdit) return onCellsEdit
		if (!onCellEdit) return undefined
		return (edits: CellEdit[]) => {
			for (const edit of edits) onCellEdit(edit.rowIndex, edit.columnName, edit.value)
		}
	}, [onCellEdit, onCellsEdit])

	const { message: liveText, announce } = useGridAnnouncer({
		columns,
		focusedCell,
		isHeaderFocused,
		liveMessage,
		masked,
		rowNumberOffset,
		rows,
		selectedCellCount: selectedCellsSet.size,
		selectedRowCount: selectedRows.size,
		sort
	})

	const notify = useCallback(
		(notice: GridNotice) => {
			announce(notice.message)
			onNotify?.(notice)
		},
		[announce, onNotify]
	)

	const [isHelpOpen, setIsHelpOpen] = useState(false)
	const openHelp = useCallback(() => setIsHelpOpen(true), [])

	function setCellsNull(cells: CellPosition[]) {
		if (!applyCellEdits) return
		const plan = planSetNull(cells, columns, rows)
		const refusal = describeSetNullRefusal(plan.refusedColumns)
		if (refusal) notify({ level: 'warning', message: refusal })
		if (plan.edits.length > 0) applyCellEdits(plan.edits)
	}

	const editingCellRef = useRef(editingCell)
	editingCellRef.current = editingCell

	const shortcutHints = useMemo<MenuShortcutHints>(() => {
		function hint(name: ShortcutName) {
			const [combo] = toShortcutList(shortcuts[name].combo)
			return combo ? formatShortcut(combo) : undefined
		}
		return {
			editCell: hint('editCell'),
			copyCells: hint('gridCopyCells'),
			setNull: hint('gridSetNull'),
			viewRow: hint('gridViewRow'),
			editRow: hint('gridEditRow'),
			duplicateRow: hint('gridDuplicateRow'),
			deleteRows: hint('deleteRows')
		}
	}, [shortcuts])

	const handleSortDirection = useStableCallback(function handleSortDirection(
		columnName: string,
		direction: 'asc' | 'desc'
	) {
		onSortChange?.({ column: columnName, direction })
	})

	const handleGridKeyDown = useGridKeyboard({
		anchorCell,
		allSelected,
		applyCellEdits,
		columns,
		editingCell,
		focusedCell,
		isHeaderFocused,
		setHeaderFocused,
		autoFitColumn,
		resizeColumnBy,
		onFilterColumn,
		onHideColumn,
		onSortDirection: onSortChange ? handleSortDirection : undefined,
		getPageSize,
		lastClickedRowRef,
		masked,
		notify,
		onDeleteSelectedRows,
		onFocusActionBar,
		onInsertRow,
		onOpenCellMenu: contextMenu.openCellMenuFromKeyboard,
		onOpenRowMenu: contextMenu.openRowMenuFromKeyboard,
		onPageChange,
		onRevertStaged,
		onStagedAction,
		onRowAction,
		onSortColumn: handleSort,
		onRowsSelect,
		onRowSelect,
		onSelectAll,
		openGoToPrompt,
		openHelp,
		commitFillSelection,
		rows,
		selectedCellsSet,
		selectedRows,
		setAnchorCell,
		setFocusedCell,
		shortcuts,
		startCellEdit: handleCellDoubleClick,
		updateCellSelection
	})

	if (columns.length === 0) {
		return <NoColumnsState />
	}

	const activeCellId = getActiveDescendantId()

	function getActiveDescendantId() {
		if (!focusedCell || !columns[focusedCell.col]) return undefined
		if (isHeaderFocused) return getHeaderCellId(gridId, focusedCell.col)
		return rows[focusedCell.row]
			? getCellId(gridId, focusedCell.row, focusedCell.col)
			: undefined
	}

	return (
		<div className='relative h-full min-h-0 w-full overflow-hidden'>
			<div id={instructionsId} className='sr-only'>
				Use the arrow keys to move between cells. Press{' '}
				{formatShortcutList(shortcuts.gridShowHelp.combo)} for the list of keyboard
				shortcuts.
			</div>
			<div role='status' aria-live='polite' aria-atomic='true' className='sr-only'>
				{liveText}
			</div>
			<div
				ref={attachScrollContainer}
				className={cn(
					'h-full min-h-0 w-full overflow-auto',
					isRightDragging && 'cursor-grabbing select-none'
				)}
				style={{ scrollbarGutter: 'stable' }}
				onContextMenuCapture={function (e) {
					if (hasRightDraggedRef.current) {
						e.preventDefault()
						e.stopPropagation()
						return
					}
					handleContextMenuCapture(e)
				}}
				onMouseDown={function (e) {
					handleRightDragStart(e)
				}}
				onWheel={function (e) {
					if (e.shiftKey) {
						e.preventDefault()
						e.currentTarget.scrollLeft += e.deltaY
					}
				}}
				onScroll={handleScroll}
			>
				<GridContextMenu
					target={contextMenu.target}
					disabled={masked}
					rows={rows}
					columns={columns}
					tableName={tableName}
					selectedRows={selectedRows}
					focusedCell={focusedCell}
					onTriggerContextMenu={contextMenu.handleTriggerContextMenu}
					onOpenChange={contextMenu.handleOpenChange}
					onFilterAdd={onFilterAdd}
					onSetCellsNull={applyCellEdits ? setCellsNull : undefined}
					isEditing={() => editingCellRef.current !== null}
					onRestoreGridFocus={() => gridRef.current?.focus()}
					shortcutHints={shortcutHints}
					startCellEdit={handleCellDoubleClick}
					onBlobAction={onBlobAction}
					onRowAction={onRowAction}
					canEditRows={canEditRows}
				>
					<table
						ref={gridRef}
						className='text-sm border-collapse select-none'
						style={{ tableLayout: 'auto', minWidth: '100%' }}
						role='grid'
						aria-label={tableName ? `Data grid for ${tableName}` : 'Data grid'}
						aria-describedby={instructionsId}
						aria-activedescendant={activeCellId}
						aria-rowcount={rows.length + 1}
						aria-colcount={columns.length + 1}
						aria-multiselectable='true'
						aria-readonly={masked || !onCellEdit || Boolean(effectiveReadOnlyReason)}
						tabIndex={0}
						onKeyDown={handleGridKeyDown}
						data-dora-grid=''
					>
						<colgroup>
							<col style={{ width: 30, minWidth: 30 }} />
							{columns.map(function (col) {
								const width = getColumnWidth(col.name)
								return (
									<col
										key={col.name}
										style={{
											width: width || DEFAULT_COLUMN_WIDTH,
											minWidth: MIN_COLUMN_WIDTH
										}}
									/>
								)
							})}
						</colgroup>
						<GridHeader
							allSelected={allSelected}
							columns={columns}
							focusedCol={isHeaderFocused && focusedCell ? focusedCell.col : null}
							gridId={gridId}
							getColumnWidth={getColumnWidth}
							onResizeDoubleClick={handleResizeDoubleClick}
							onResizeStart={handleResizeStart}
							onSelectAll={onSelectAll}
							onSort={handleSort}
							resizingColumn={resizingColumn}
							someSelected={someSelected}
							sort={sort}
						/>
						<VirtualizedGridBody
							handleRef={bodyHandleRef}
							scrollElement={scrollElement}
							virtualized={rows.length > VIRTUALIZE_THRESHOLD}
							gridId={gridId}
							columns={columns}
							draftInsertIndex={draftInsertIndex}
							draftRow={draftRow}
							attachEditInput={attachEditInput}
							editingCell={editingCell}
							editValue={editValue}
							focusedCell={isHeaderFocused ? null : focusedCell}
							getColumnWidth={getColumnWidth}
							onCellContextMenu={contextMenu.armCell}
							onRowContextMenu={contextMenu.armRow}
							handleCellDoubleClick={handleCellDoubleClick}
							handleCellMouseDown={handleCellMouseDown}
							handleCellMouseEnter={handleCellMouseEnter}
							handleEditKeyDown={handleEditKeyDown}
							handleRowClick={handleRowClick}
							handleEditBlur={handleEditBlur}
							handleSelectCommit={handleSelectCommit}
							onDraftCancel={onDraftCancel}
							onDraftChange={onDraftChange}
							onDraftSave={onDraftSave}
							onFKNavigate={onFKNavigate}
							onRowSelect={onRowSelect}
							pendingEdits={pendingEdits}
							primaryKeyColumnName={primaryKeyColumnName}
							rows={rows}
							selectedCellsByRow={selectedCellsByRow}
							selectedRows={selectedRows}
							highlightedRows={highlightedRows}
							masked={masked}
							setEditValue={setEditValue}
							hasActiveFilters={hasActiveFilters}
							onClearFilters={onClearFilters}
							onAddRecord={onAddRecord}
							isBeyondFirstPage={rowNumberOffset > 0}
							onGoToFirstPage={onGoToFirstPage}
						/>
					</table>
				</GridContextMenu>
			</div>
			{isGoToOpen && (
				<GoToCellPrompt
					context={{
						columns,
						focusedCell,
						loadedRowCount: rows.length,
						rowNumberOffset,
						totalRowCount: totalRowCount ?? rowNumberOffset + rows.length
					}}
					onClose={closeGoToPrompt}
					onAnnounce={announce}
					onGo={(target) => {
						closeGoToPrompt(true)
						if (target.isLoaded) {
							focusCell({
								row: target.absoluteRow - rowNumberOffset,
								col: target.col
							})
							return
						}
						onRequestRow?.(target.absoluteRow, target.col)
					}}
				/>
			)}
			<GridCheatSheetDialog
				open={isHelpOpen}
				onOpenChange={setIsHelpOpen}
				onReturnFocus={() => gridRef.current?.focus()}
				shortcuts={shortcuts}
			/>
			{focusedCell &&
				!isHeaderFocused &&
				!editingCell &&
				(effectiveReadOnlyReason
					? readOnlyHintDismissedKey !== workspaceStateKey
					: !editHintDismissed) && (
					<div
						role='note'
						data-testid='grid-edit-hint'
						className='pointer-events-auto absolute bottom-2 right-3 z-20 flex items-center gap-2 rounded-md border border-border bg-popover/95 px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm backdrop-blur-xs'
					>
						{effectiveReadOnlyReason ? (
							<>
								<Lock
									className='h-3.5 w-3.5 shrink-0 text-muted-foreground'
									aria-hidden='true'
								/>
								<span>{effectiveReadOnlyReason}</span>
							</>
						) : (
							<>
								<Pencil
									className='h-3.5 w-3.5 shrink-0 text-muted-foreground'
									aria-hidden='true'
								/>
								<span>
									Double-click or press{' '}
									<kbd className='rounded border border-border bg-muted px-1 py-0.5 font-mono text-[11px]'>
										{formatShortcutList(shortcuts.editCell.combo)}
									</kbd>{' '}
									to {isDryEditMode ? 'stage an edit' : 'edit'}
								</span>
							</>
						)}
						<button
							type='button'
							aria-label='Dismiss edit hint'
							onClick={function () {
								if (effectiveReadOnlyReason) {
									setReadOnlyHintDismissedKey(workspaceStateKey)
								} else {
									dismissEditHint()
								}
							}}
							className='ml-1 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground'
						>
							<X className='h-3 w-3' aria-hidden='true' />
						</button>
					</div>
				)}
			<ScrollHint containerRef={scrollContainerRef} />
		</div>
	)
})
