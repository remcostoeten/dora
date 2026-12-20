import {
	Table2,
	MoreHorizontal,
	CornerDownRight,
	Eye,
	Copy,
	FileJson,
	FileCode,
	Pencil,
	Trash2,
	CopyPlus,
	Download,
	Check,
	X,
	Info,
	Terminal
} from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { selectActiveTableId, useWorkspaceSelector } from '@studio/core/workspace-store'
import { useMenuKeys } from '@studio/shared/hooks/use-menu-keys'
import { useStableCallback } from '@studio/shared/hooks/use-stable-callback'
import { Button } from '@studio/shared/ui/button'
import { Checkbox } from '@studio/shared/ui/checkbox'
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuShortcut,
	ContextMenuSub,
	ContextMenuSubTrigger,
	ContextMenuSubContent,
	ContextMenuTrigger
} from '@studio/shared/ui/context-menu'
import { cn } from '@studio/shared/utils/cn'
import { TableItem, SortedColumn } from '../types'
import { TableContextMenu } from './table-context-menu'

export type TableRightClickAction =
	| 'view-table'
	| 'view-info'
	| 'edit-name'
	| 'delete-table'
	| 'duplicate-table'
	| 'copy-name'
	| 'export-schema'
	| 'export-json'
	| 'export-sql'
	| 'open-in-sql-console'
	| 'truncate'

function getTableIcon(type: TableItem['type']) {
	switch (type) {
		case 'view':
			return Eye
		case 'materialized-view':
			return Eye
		default:
			return Table2
	}
}

function formatRowCount(count: number | string): string {
	if (typeof count === 'string') return count
	if (count >= 1000) {
		return `${(count / 1000).toFixed(count >= 10000 ? 1 : 2).replace(/\.?0+$/, '')}K`
	}
	return count.toString()
}

type TableItemRowProps = {
	item: TableItem
	isSelected?: boolean
	isMultiSelectMode?: boolean
	hasSorting?: boolean
	isEditing?: boolean
	canAlterTables: boolean
	onEditStart: (tableId: string) => void
	onEditSave: (tableId: string, newName: string) => void
	onEditCancel: () => void
	onSelect: (tableId: string) => void
	onPrefetch: (tableId: string) => void
	onMultiSelect: (tableId: string, checked: boolean) => void
	onContextAction: (tableId: string, action: string) => void
	onArmContextMenu: (tableId: string) => void
}

/**
 * One sidebar row. Memoized, and it reads whether it is the open table from
 * the store on its own: a table switch renders the row that lost the highlight
 * and the row that gained it, and neither the list nor the sidebar around it.
 * The row does not own a context menu — it arms the list's shared one from
 * `onContextMenu` — and only mounts the "more actions" dropdown while it is open.
 * Its actions button mounts on the first hover or focus, so a schema switch does
 * not render one per row.
 */
const TableItemRow = memo(function TableItemRow({
	item,
	isSelected,
	isMultiSelectMode,
	hasSorting,
	isEditing,
	canAlterTables,
	onEditStart,
	onEditSave,
	onEditCancel,
	onSelect,
	onPrefetch,
	onMultiSelect,
	onContextAction,
	onArmContextMenu
}: TableItemRowProps) {
	const isActive = useWorkspaceSelector(function (state) {
		return selectActiveTableId(state) === item.id
	})
	const [showContextMenu, setShowContextMenu] = useState(false)
	const [isEngaged, setIsEngaged] = useState(false)
	const [isMenuClosing, setIsMenuClosing] = useState(false)
	const closingTimerRef = useRef<number | undefined>(undefined)
	const [editValue, setEditValue] = useState(item.name)
	const inputRef = useRef<HTMLInputElement>(null)
	const Icon = getTableIcon(item.type)
	const hasSortedColumns = hasSorting && item.sortedColumns && item.sortedColumns.length > 0

	useEffect(function () {
		return function () {
			window.clearTimeout(closingTimerRef.current)
		}
	}, [])

	// Keep the trigger button mounted with a valid bounding box while the dropdown
	// plays its exit animation. Otherwise the anchor collapses to display:none and
	// Radix re-positions the still-visible menu to the top-left of the screen.
	function handleContextMenuOpenChange(open: boolean) {
		setShowContextMenu(open)
		window.clearTimeout(closingTimerRef.current)
		if (open) {
			setIsMenuClosing(false)
		} else {
			setIsMenuClosing(true)
			closingTimerRef.current = window.setTimeout(function () {
				setIsMenuClosing(false)
			}, 250)
		}
	}

	useEffect(() => {
		if (!isEditing) return

		function focusInput() {
			const input = inputRef.current
			if (!input) return
			input.focus()
			input.setSelectionRange(input.value.length, input.value.length)
		}

		const frameId = requestAnimationFrame(focusInput)
		const timeoutId = window.setTimeout(focusInput, 0)

		return function () {
			cancelAnimationFrame(frameId)
			window.clearTimeout(timeoutId)
		}
	}, [isEditing])

	const [syncedName, setSyncedName] = useState(item.name)
	if (syncedName !== item.name) {
		setSyncedName(item.name)
		setEditValue(item.name)
	}

	const [wasEditing, setWasEditing] = useState(isEditing)
	if (wasEditing !== isEditing) {
		setWasEditing(isEditing)
		setEditValue(item.name)
	}

	function commitEdit() {
		const newName = editValue.trim()
		if (newName && newName !== item.name) {
			onEditSave(item.id, newName)
		} else {
			onEditCancel()
		}
	}

	function handleEditKeyDown(e: React.KeyboardEvent) {
		if (e.key === 'Enter' && e.target === inputRef.current) {
			e.preventDefault()
			commitEdit()
		} else if (e.key === 'Escape') {
			e.preventDefault()
			onEditCancel()
		}
	}

	function handleEditBlur(e: React.FocusEvent<HTMLDivElement>) {
		if (e.currentTarget.contains(e.relatedTarget)) return
		commitEdit()
	}

	function startEditing() {
		requestAnimationFrame(function () {
			onEditStart(item.id)
		})
	}

	function handleRowKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
		if (isEditing) {
			return
		}

		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault()
			onSelect(item.id)
			return
		}

		if (e.key === 'F2') {
			e.preventDefault()
			startEditing()
		}
	}

	const actionsButton = (
		<Button
			variant='ghost'
			size='icon'
			className={cn(
				'h-5 w-5 shrink-0 hidden group-hover:flex group-focus-within:flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 text-muted-foreground hover:text-sidebar-foreground hover:bg-transparent',
				(showContextMenu || isMenuClosing) && 'opacity-100 flex'
			)}
			aria-label={`Open actions for ${item.name}`}
			onClick={(e) => {
				e.stopPropagation()
				setShowContextMenu(true)
			}}
		>
			<MoreHorizontal className='h-3.5 w-3.5' />
		</Button>
	)

	return (
		<div>
			<div
				className={cn(
					'group flex items-center gap-2 px-2 py-1.5 cursor-pointer focus-visible:bg-focus-strong',
					isActive && 'bg-sidebar-accent',
					!isActive && 'hover:bg-sidebar-accent/60'
				)}
				role='treeitem'
				tabIndex={0}
				aria-current={isActive ? 'page' : undefined}
				aria-selected={isMultiSelectMode ? isSelected : undefined}
				aria-label={`${item.name}, ${item.schemaName ? `schema ${item.schemaName}, ` : ''}${item.type}, ${formatRowCount(item.rowCount)} rows`}
				onClick={() => onSelect(item.id)}
				onMouseEnter={() => {
					setIsEngaged(true)
					onPrefetch(item.id)
				}}
				onFocus={() => {
					setIsEngaged(true)
					onPrefetch(item.id)
				}}
				onKeyDown={handleRowKeyDown}
				onContextMenu={() => onArmContextMenu(item.id)}
			>
				{isMultiSelectMode && (
					<Checkbox
						checked={isSelected}
						onCheckedChange={(checked) => onMultiSelect(item.id, checked === true)}
						onClick={(e) => e.stopPropagation()}
						className='shrink-0'
					/>
				)}

				<Icon className='h-4 w-4 text-muted-foreground shrink-0' />

				{isEditing ? (
					<div
						className='flex min-w-0 flex-1 items-center gap-1'
						onKeyDown={handleEditKeyDown}
						onBlur={handleEditBlur}
					>
						<input
							ref={inputRef}
							type='text'
							value={editValue}
							onChange={(e) => setEditValue(e.target.value)}
							data-no-shortcuts='true'
							className='-ml-1 min-w-0 flex-1 h-5 px-1 text-sm bg-transparent border-none outline-hidden'
							onClick={(e) => e.stopPropagation()}
						/>
						<Button
							variant='ghost'
							size='icon'
							className='h-5 w-5 shrink-0'
							aria-label={`Save table name for ${item.name}`}
							onMouseDown={(e) => e.preventDefault()}
							onClick={(e) => {
								e.stopPropagation()
								commitEdit()
							}}
						>
							<Check className='h-3 w-3' />
						</Button>
						<Button
							variant='ghost'
							size='icon'
							className='h-5 w-5 shrink-0'
							aria-label={`Cancel renaming ${item.name}`}
							onMouseDown={(e) => e.preventDefault()}
							onClick={(e) => {
								e.stopPropagation()
								onEditCancel()
							}}
						>
							<X className='h-3 w-3' />
						</Button>
					</div>
				) : (
					<span className='flex-1 text-sm text-sidebar-foreground truncate'>
						{item.name}
					</span>
				)}

				{item.schemaName && !isEditing && (
					<span
						title={item.schemaName}
						className='max-w-20 shrink-0 truncate text-xs text-muted-foreground'
					>
						{item.schemaName}
					</span>
				)}

				{!isEditing && !showContextMenu && !isMenuClosing && (
					<span className='text-xs text-muted-foreground tabular-nums shrink-0 group-hover:hidden'>
						{formatRowCount(item.rowCount)}
					</span>
				)}

				{showContextMenu || isMenuClosing ? (
					<TableContextMenu
						open={showContextMenu}
						onOpenChange={handleContextMenuOpenChange}
						canAlterTables={canAlterTables}
						onAction={(action) => onContextAction(item.id, action)}
					>
						{actionsButton}
					</TableContextMenu>
				) : isEngaged && !isEditing ? (
					actionsButton
				) : null}
			</div>

			{hasSortedColumns && (
				<div className='ml-4'>
					{item.sortedColumns?.map((col) => (
						<SortedColumnRow key={col.id} column={col} />
					))}
				</div>
			)}
		</div>
	)
})

type SortedColumnRowProps = {
	column: SortedColumn
}

function SortedColumnRow({ column }: SortedColumnRowProps) {
	return (
		<div className='flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground hover:bg-sidebar-accent/40 cursor-pointer transition-colors'>
			<CornerDownRight className='h-3 w-3 shrink-0' />
			<span className='truncate'>{column.name}</span>
		</div>
	)
}

type TableRightClickMenuItemsProps = {
	canAlterTables: boolean
	onAction: (action: TableRightClickAction) => void
}

function TableRightClickMenuItems({ canAlterTables, onAction }: TableRightClickMenuItemsProps) {
	return (
		<>
			<ContextMenuItem data-menu-key='v' onClick={() => onAction('view-table')}>
				<Eye />
				<span>View table</span>
				<ContextMenuShortcut>V</ContextMenuShortcut>
			</ContextMenuItem>
			<ContextMenuItem data-menu-key='o' onClick={() => onAction('open-in-sql-console')}>
				<Terminal />
				<span>Open in SQL console</span>
				<ContextMenuShortcut>O</ContextMenuShortcut>
			</ContextMenuItem>
			{canAlterTables && (
				<>
					<ContextMenuItem data-menu-key='e' onClick={() => onAction('edit-name')}>
						<Pencil />
						<span>Edit name</span>
						<ContextMenuShortcut>E</ContextMenuShortcut>
					</ContextMenuItem>
					<ContextMenuItem data-menu-key='dt' onClick={() => onAction('duplicate-table')}>
						<CopyPlus />
						<span>Duplicate table</span>
						<ContextMenuShortcut>D T</ContextMenuShortcut>
					</ContextMenuItem>
				</>
			)}
			<ContextMenuItem data-menu-key='i' onClick={() => onAction('view-info')}>
				<Info />
				<span>View info</span>
				<ContextMenuShortcut>I</ContextMenuShortcut>
			</ContextMenuItem>
			<ContextMenuSeparator />
			<ContextMenuItem data-menu-key='c' onClick={() => onAction('copy-name')}>
				<Copy />
				<span>Copy table name</span>
				<ContextMenuShortcut>C</ContextMenuShortcut>
			</ContextMenuItem>
			<ContextMenuSub>
				<ContextMenuSubTrigger>
					<Download />
					<span>Export</span>
				</ContextMenuSubTrigger>
				<ContextMenuSubContent className='w-[160px]'>
					<ContextMenuItem onClick={() => onAction('export-schema')}>
						<FileCode />
						<span>Copy schema</span>
					</ContextMenuItem>
					<ContextMenuItem onClick={() => onAction('export-json')}>
						<FileJson />
						<span>Copy as JSON</span>
					</ContextMenuItem>
					<ContextMenuItem onClick={() => onAction('export-sql')}>
						<FileCode />
						<span>Copy as SQL</span>
					</ContextMenuItem>
				</ContextMenuSubContent>
			</ContextMenuSub>
			{canAlterTables && (
				<>
					<ContextMenuSeparator />
					<ContextMenuItem
						data-menu-key='a'
						onClick={() => onAction('delete-table')}
						variant='destructive'
					>
						<Trash2 />
						<span>Drop table</span>
						<ContextMenuShortcut>A</ContextMenuShortcut>
					</ContextMenuItem>
				</>
			)}
		</>
	)
}

type Props = {
	tables: TableItem[]
	selectedTableIds?: string[]
	isMultiSelectMode?: boolean
	activeSortingTableIds?: string[]
	editingTableId?: string
	onTableSelect?: (tableId: string) => void
	onTablePrefetch?: (tableId: string) => void
	onTableMultiSelect?: (tableId: string, checked: boolean) => void
	onContextAction?: (tableId: string, action: string) => void
	onRightClickAction?: (action: TableRightClickAction, tableId: string) => void
	onTableRename?: (tableId: string, newName: string) => void
	canAlterTables?: boolean
}

const NO_IDS: string[] = []

export const TableList = memo(function TableList({
	tables,
	selectedTableIds = NO_IDS,
	isMultiSelectMode = false,
	activeSortingTableIds = NO_IDS,
	editingTableId,
	onTableSelect,
	onTablePrefetch,
	onTableMultiSelect,
	onContextAction,
	onRightClickAction,
	onTableRename,
	canAlterTables = true
}: Props) {
	const [internalEditingId, setInternalEditingId] = useState<string | undefined>()
	const effectiveEditingId = editingTableId ?? internalEditingId

	const [menuTableId, setMenuTableId] = useState<string | null>(null)
	const armedTableIdRef = useRef<string | null>(null)
	const handleMenuKeyDown = useMenuKeys()

	const handleEditStart = useCallback(
		function handleEditStart(tableId: string) {
			if (canAlterTables) setInternalEditingId(tableId)
		},
		[canAlterTables]
	)

	const handleEditSave = useStableCallback(function handleEditSave(
		tableId: string,
		newName: string
	) {
		onTableRename?.(tableId, newName)
		setInternalEditingId(undefined)
	})

	const handleEditCancel = useCallback(function handleEditCancel() {
		setInternalEditingId(undefined)
	}, [])

	const handleSelect = useStableCallback(function handleSelect(tableId: string) {
		onTableSelect?.(tableId)
	})
	const handlePrefetch = useStableCallback(function handlePrefetch(tableId: string) {
		onTablePrefetch?.(tableId)
	})
	const handleMultiSelect = useStableCallback(function handleMultiSelect(
		tableId: string,
		checked: boolean
	) {
		onTableMultiSelect?.(tableId, checked)
	})
	const handleContextAction = useStableCallback(function handleContextAction(
		tableId: string,
		action: string
	) {
		if (action === 'edit-name') {
			handleEditStart(tableId)
			return
		}
		onContextAction?.(tableId, action)
	})

	const armContextMenu = useCallback(function armContextMenu(tableId: string) {
		armedTableIdRef.current = tableId
	}, [])

	function handleTriggerContextMenu(event: React.MouseEvent) {
		const armed = armedTableIdRef.current
		armedTableIdRef.current = null
		if (!armed) {
			event.preventDefault()
			return
		}
		setMenuTableId(armed)
	}

	function handleRightClickAction(action: TableRightClickAction) {
		if (!menuTableId) return
		if (action === 'edit-name') {
			const tableId = menuTableId
			requestAnimationFrame(function () {
				handleEditStart(tableId)
			})
			return
		}
		onRightClickAction?.(action, menuTableId)
	}

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild onContextMenu={handleTriggerContextMenu}>
				<div className='flex flex-col py-1' role='tree' aria-label='Database tables'>
					{tables.map((table) => (
						<TableItemRow
							key={table.id}
							item={table}
							isSelected={selectedTableIds.includes(table.id)}
							isMultiSelectMode={isMultiSelectMode}
							hasSorting={activeSortingTableIds.includes(table.id)}
							isEditing={effectiveEditingId === table.id}
							canAlterTables={canAlterTables}
							onEditStart={handleEditStart}
							onEditSave={handleEditSave}
							onEditCancel={handleEditCancel}
							onSelect={handleSelect}
							onPrefetch={handlePrefetch}
							onMultiSelect={handleMultiSelect}
							onContextAction={handleContextAction}
							onArmContextMenu={armContextMenu}
						/>
					))}
				</div>
			</ContextMenuTrigger>
			<ContextMenuContent className='min-w-[200px]' onKeyDown={handleMenuKeyDown}>
				{menuTableId ? (
					<TableRightClickMenuItems
						canAlterTables={canAlterTables}
						onAction={handleRightClickAction}
					/>
				) : null}
			</ContextMenuContent>
		</ContextMenu>
	)
})
