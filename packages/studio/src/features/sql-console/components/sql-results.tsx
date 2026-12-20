import {
	Table2,
	Braces,
	Download,
	Copy,
	Trash2,
	CircleCheck,
	Database,
	BarChart3,
	Sparkles,
	Loader2,
	Ban
} from 'lucide-react'
import { askAi, buildFixErrorPrompt } from '@studio/features/ai-assistant/ai-actions'
import { QueryPlanPanel, isExplainQuery } from './query-plan-panel'
import { useAsyncRowCount } from '../hooks/use-async-row-count'
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle
} from '@studio/shared/ui/alert-dialog'
import { lazy, memo, Suspense, useState, useRef, useEffect, useMemo, useCallback } from 'react'
import type React from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDataMutation } from '@studio/core/data-provider'
import { useSettings } from '@studio/core/settings'
import { useStableCallback } from '@studio/shared/hooks/use-stable-callback'
import { MASK_TOKEN, maskRowsForJson } from '@studio/core/privacy/mask'
import { Button } from '@studio/shared/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/shared/ui/tooltip'
import {
	ContextMenu,
	ContextMenuTrigger,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator
} from '@studio/shared/ui/context-menu'
import { Input } from '@studio/shared/ui/input'
import { ScrollArea } from '@studio/shared/ui/scroll-area'
import { useToast } from '@studio/shared/ui/use-toast'
import { layoutWhileVisible } from '@studio/core/editor-host'
import { remeasureMonacoFonts } from '@studio/shared/lib/font-loader'
import { cn } from '@studio/shared/utils/cn'
import { areValuesEqual } from '@studio/shared/utils/value-equality'
const Editor = lazy(function () {
	return import('@studio/monaco-workers').then(function () {
		return import('@monaco-editor/react')
	})
})
const ResultChartPanel = lazy(function () {
	return import('@studio/features/result-charts/result-chart-panel').then(function (m) {
		return { default: m.ResultChartPanel }
	})
})
import type { ResultChartConfig } from '@studio/features/result-charts/types'
import { formatCellValue as renderCellValue } from '@studio/features/database-studio/components/data-grid/cell-value'
import {
	hasLineBreak,
	keepLineBreaks
} from '@studio/features/database-studio/components/data-grid/use-cell-editing'
import type { ColumnDefinition } from '@studio/features/database-studio/types'
import { inferColumnDefinitions } from '../lib/infer-column-definitions'
import { normalizeValueForInsert } from '@studio/features/database-studio/utils/studio-data'
import { filterResultRows, searchRowSource } from '../lib/filter-result-rows'
import { RESULT_WINDOW_MARGIN, getMissingRowBlock, mergeLoadedRows } from '../lib/result-window'
import { resolveMutationPrimaryKey } from '../mutation-primary-key'
import { SqlQueryResult, ResultViewMode, TableInfo } from '../types'
import { EmptyState } from '@studio/shared/ui/empty-state'
import { RecordIllustration } from '@studio/shared/ui/empty-state-illustrations'

type Props = {
	result: SqlQueryResult | null
	isExecuting?: boolean
	isSlowQuery?: boolean
	onCancel?: () => void
	viewMode: ResultViewMode
	onViewModeChange: (mode: ResultViewMode) => void
	onExport: () => void
	chartConfig: ResultChartConfig | null
	onChartConfigChange: (config: ResultChartConfig) => void
	connectionId?: string
	showFilter?: boolean
	onRefresh?: () => void
	sourceTable?: string
	query?: string
	schemaTables?: TableInfo[]
}

type EditingCell = {
	rowData: Record<string, unknown>
	column: string
	originalValue: unknown
	originalText: string
	value: string
}

function toEditText(value: unknown): string {
	if (value === null || value === undefined) return ''
	return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function formatCellTitle(value: unknown): string {
	if (value === null || value === undefined) {
		return 'NULL'
	}
	if (typeof value === 'boolean') {
		return value ? 'TRUE' : 'FALSE'
	}
	if (typeof value === 'object') {
		return JSON.stringify(value)
	}
	return String(value)
}

type SourceSearch = {
	result: SqlQueryResult
	text: string
	rows: Record<string, unknown>[]
	status: 'searching' | 'done' | 'failed'
}

const SOURCE_SEARCH_DELAY_MS = 200

type ResultRowProps = {
	row: Record<string, unknown>
	rowIndex: number
	columns: string[]
	columnDefinitions: ColumnDefinition[]
	isMutable: boolean
	masked: boolean
	editingColumn: string | null
	editingValue: string
	isEditingMultiline: boolean
	inputRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement>
	onArmContextMenu: (row: Record<string, unknown>) => void
	onStartEdit: (row: Record<string, unknown>, column: string, value: unknown) => void
	onEditValueChange: (value: string) => void
	onSaveEdit: () => void
	onCancelEdit: () => void
}

const ResultRow = memo(function ResultRow({
	row,
	rowIndex,
	columns,
	columnDefinitions,
	isMutable,
	masked,
	editingColumn,
	editingValue,
	isEditingMultiline,
	inputRef,
	onArmContextMenu,
	onStartEdit,
	onEditValueChange,
	onSaveEdit,
	onCancelEdit
}: ResultRowProps) {
	function handleEditKeyDown(e: React.KeyboardEvent) {
		const isLineBreak =
			isEditingMultiline && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
		if (e.key === 'Enter' && !isLineBreak) {
			e.preventDefault()
			e.stopPropagation()
			onSaveEdit()
		} else if (e.key === 'Escape') {
			onCancelEdit()
		}
	}

	return (
		<tr
			className='hover:bg-sidebar-accent/50 transition-colors group'
			onContextMenu={() => onArmContextMenu(row)}
		>
			<td className='px-2 py-1.5 text-center text-xs text-muted-foreground border-b border-r border-sidebar-border group-hover:bg-sidebar-accent'>
				{rowIndex + 1}
			</td>
			{columns.map((col, colIndex) => {
				const isEditing = editingColumn === col
				const isFloatingEditor = isEditing && isEditingMultiline
				const cellValue = row[col]

				const canEditCell = isMutable && !masked

				return (
					<td
						key={col}
						tabIndex={canEditCell && !isEditing ? 0 : undefined}
						className={cn(
							'px-3 py-1.5 text-sidebar-foreground border-b border-r border-sidebar-border last:border-r-0 font-mono whitespace-nowrap relative min-h-[30px]',
							canEditCell
								? 'cursor-cell focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary'
								: 'cursor-default'
						)}
						onDoubleClick={() => {
							if (!canEditCell || isEditing) return
							onStartEdit(row, col, cellValue)
						}}
						onKeyDown={(e) => {
							if (!canEditCell || isEditing) return
							if (e.target !== e.currentTarget) return
							if (e.key === 'Enter' || e.key === 'F2') {
								e.preventDefault()
								onStartEdit(row, col, cellValue)
							}
						}}
					>
						{isEditing && !isFloatingEditor ? (
							<Input
								ref={inputRef as React.RefObject<HTMLInputElement>}
								aria-label={`Edit ${col} in row ${rowIndex + 1}`}
								className='h-6 w-full min-w-[100px] px-1 py-0 text-sm font-mono bg-background border-primary absolute inset-0 rounded-none z-20'
								value={editingValue}
								onChange={(e) => onEditValueChange(e.target.value)}
								onBlur={() => onSaveEdit()}
								onKeyDown={handleEditKeyDown}
							/>
						) : masked ? (
							<div className='truncate max-w-[300px]'>
								<span className='select-none tracking-widest text-muted-foreground'>
									{MASK_TOKEN}
								</span>
							</div>
						) : (
							<>
								<div
									className={cn(
										'truncate max-w-[300px]',
										isFloatingEditor && 'invisible'
									)}
									title={formatCellTitle(cellValue)}
								>
									{renderCellValue(cellValue, columnDefinitions[colIndex])}
								</div>
								{isFloatingEditor && (
									<textarea
										ref={inputRef as React.RefObject<HTMLTextAreaElement>}
										aria-label={`Edit ${col} in row ${rowIndex + 1}`}
										className='absolute left-0 top-0 z-5 h-28 w-full min-w-[100px] resize-none border border-primary bg-background px-1 py-0 font-mono text-sm shadow-md'
										value={editingValue}
										onChange={(e) => onEditValueChange(e.target.value)}
										onBlur={() => onSaveEdit()}
										onKeyDown={handleEditKeyDown}
									/>
								)}
							</>
						)}
					</td>
				)
			})}
		</tr>
	)
})

export const SqlResults = memo(function SqlResults({
	result,
	isExecuting = false,
	isSlowQuery = false,
	onCancel,
	viewMode,
	onViewModeChange,
	onExport,
	chartConfig,
	onChartConfigChange,
	connectionId,
	showFilter,
	onRefresh,
	sourceTable,
	query,
	schemaTables
}: Props) {
	const isCancelled = Boolean(result?.cancelled || result?.error === 'Query cancelled')
	const asyncRowCount = useAsyncRowCount(
		connectionId,
		sourceTable || result?.sourceTable,
		!!result && !result.error && !isCancelled && result.queryType === 'SELECT'
	)
	const { updateCell, deleteRows } = useDataMutation()
	const { settings } = useSettings()
	const masked = settings.privacyMaskData
	const { toast } = useToast()
	const [editingCell, setEditingCell] = useState<EditingCell | null>(null)
	const [filterText, setFilterText] = useState('')
	const [sourceSearch, setSourceSearch] = useState<SourceSearch | null>(null)
	const [rowToDelete, setRowToDelete] = useState<Record<string, unknown> | null>(null)
	const [loadedRows, setLoadedRows] = useState<Map<number, Record<string, unknown>>>(new Map())
	const [menuRow, setMenuRow] = useState<Record<string, unknown> | null>(null)
	const armedRowRef = useRef<Record<string, unknown> | null>(null)
	const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
	const isSavingEditRef = useRef(false)

	useEffect(() => {
		if (editingCell && inputRef.current) {
			inputRef.current.focus()
		}
	}, [editingCell])

	useEffect(() => {
		if (!result) {
			setLoadedRows(new Map())
			return
		}

		const rows = new Map<number, Record<string, unknown>>()
		for (let index = 0; index < result.rows.length; index++) rows.set(index, result.rows[index])
		setLoadedRows(rows)
	}, [result])

	const successMessage = useMemo(() => {
		if (!result || result.error || isCancelled) return null

		if (result.queryType === 'SELECT') {
			return result.rowCount === 0
				? 'Query returned 0 rows.'
				: 'Query executed successfully.'
		}

		const affected = result.affectedRows ?? result.rowCount
		if (typeof affected === 'number' && affected >= 0) {
			return `Statement executed successfully. ${affected} row${affected !== 1 ? 's' : ''} affected.`
		}

		return 'Statement executed successfully.'
	}, [result, isCancelled])

	// In privacy mode the JSON view must not leak raw values either, so mask the
	// rows before serializing. Only serialized while the JSON view is showing —
	// stringifying a large result set is too expensive to pay on every query
	// when the table view is active.
	const resultJsonText = useMemo(() => {
		if (!result || viewMode !== 'json') return ''
		const rows = masked ? maskRowsForJson(result.rows) : result.rows
		return JSON.stringify(rows, null, 2)
	}, [result, masked, viewMode])

	async function copyResultJson(): Promise<void> {
		if (!result) return
		const rows: Record<string, unknown>[] = []
		if (result.rowSource) {
			for await (const page of result.rowSource.pages()) rows.push(...page)
		} else {
			rows.push(...result.rows)
		}
		await navigator.clipboard.writeText(
			JSON.stringify(masked ? maskRowsForJson(rows) : rows, null, 2)
		)
	}

	const cellColumns = useMemo(() => {
		if (!result) return new Map<string, ColumnDefinition>()
		return inferColumnDefinitions(result.columns, result.rows, result.columnDefinitions)
	}, [result])

	const rowColumnDefinitions = useMemo(() => {
		if (!result) return []
		return result.columns.map(
			(col): ColumnDefinition =>
				cellColumns.get(col) ?? {
					name: col,
					type: 'text',
					nullable: true,
					primaryKey: false
				}
		)
	}, [result, cellColumns])

	function normalizeCellValue(columnName: string, value: string): unknown {
		const column = result?.columnDefinitions?.find(function (definition) {
			return definition.name === columnName
		})
		if (!column) return value

		return normalizeValueForInsert({ ...column, type: column.type ?? '' }, value)
	}

	const primaryKeyResolution = useMemo(() => {
		if (!result) return null
		return resolveMutationPrimaryKey({
			sourceTable: result.sourceTable,
			resultColumns: result.columns,
			columnDefinitions: result.columnDefinitions,
			schemaTables: schemaTables ?? []
		})
	}, [result, schemaTables])

	const mutationContext = useMemo(() => {
		if (!result?.sourceTable || !connectionId) return null
		if (primaryKeyResolution?.kind !== 'ok') return null

		return {
			tableName: result.sourceTable,
			primaryKeyName: primaryKeyResolution.name
		}
	}, [connectionId, result, primaryKeyResolution])

	const mutationDisabledReason = useMemo(() => {
		if (!result || !connectionId) {
			return 'Connect to a database to enable row mutations.'
		}
		if (primaryKeyResolution?.kind === 'disabled') {
			return primaryKeyResolution.reason
		}
		return null
	}, [connectionId, result, primaryKeyResolution])

	function handleCellDoubleClick(
		rowData: Record<string, unknown>,
		column: string,
		value: unknown
	) {
		if (!mutationContext) return

		isSavingEditRef.current = false
		setEditingCell({
			rowData,
			column,
			originalValue: value,
			originalText: toEditText(value),
			value: toEditText(value)
		})
	}

	async function handleSaveCell() {
		if (!editingCell || !result || !connectionId || !mutationContext) return
		if (isSavingEditRef.current) return
		const editedText = keepLineBreaks(editingCell.value, editingCell.originalText)
		if (editedText === editingCell.originalText) {
			setEditingCell(null)
			return
		}
		isSavingEditRef.current = true

		const row = editingCell.rowData
		const column = editingCell.column

		function closeSavedCell() {
			setEditingCell((current) =>
				current?.rowData === row && current.column === column ? null : current
			)
		}

		const pkValue = row[mutationContext.primaryKeyName]
		const normalizedNewValue = normalizeCellValue(editingCell.column, editedText)

		try {
			if (pkValue === undefined) {
				toast({
					title: 'Failed to update cell',
					description: 'Primary key value was not found for this row.',
					variant: 'destructive'
				})
				return
			}

			if (areValuesEqual(editingCell.originalValue, normalizedNewValue)) {
				closeSavedCell()
				return
			}

			await updateCell.mutateAsync({
				connectionId,
				tableName: mutationContext.tableName,
				primaryKeyColumn: mutationContext.primaryKeyName,
				primaryKeyValue: pkValue,
				columnName: editingCell.column,
				newValue: normalizedNewValue
			})
			closeSavedCell()
			onRefresh?.()
		} catch (e) {
			toast({
				title: 'Failed to update cell',
				description: e instanceof Error ? e.message : 'An error occurred',
				variant: 'destructive'
			})
		} finally {
			isSavingEditRef.current = false
		}
	}

	function handleDeleteRow(rowData: Record<string, unknown>) {
		if (!mutationContext) return

		if (settings.confirmBeforeDelete) {
			setRowToDelete(rowData)
		} else {
			performDeleteRow(rowData)
		}
	}

	async function performDeleteRow(rowData: Record<string, unknown>) {
		if (!result || !connectionId || !mutationContext) return
		const pkValue = rowData[mutationContext.primaryKeyName]

		if (pkValue === undefined) {
			toast({
				title: 'Failed to delete row',
				description: 'Primary key value was not found for this row.',
				variant: 'destructive'
			})
			return
		}

		deleteRows.mutate(
			{
				connectionId,
				tableName: mutationContext.tableName,
				primaryKeyColumn: mutationContext.primaryKeyName,
				primaryKeyValues: [pkValue]
			},
			{
				onError: (e) => {
					toast({
						title: 'Failed to delete row',
						description: e instanceof Error ? e.message : 'An error occurred',
						variant: 'destructive'
					})
				},
				onSuccess: () => {
					onRefresh?.()
					setRowToDelete(null)
				}
			}
		)
	}

	useEffect(() => {
		const source = result?.rowSource
		if (!result || !source || !filterText) {
			setSourceSearch(null)
			return
		}

		const controller = new AbortController()
		function publish(rows: Record<string, unknown>[], status: SourceSearch['status']) {
			if (controller.signal.aborted || !result) return
			setSourceSearch({ result, text: filterText, rows, status })
		}

		const timer = setTimeout(() => {
			searchRowSource(source, filterText, controller.signal, (rows) =>
				publish(rows, 'searching')
			)
				.then((rows) => publish(rows, 'done'))
				.catch((error) => {
					console.error('Failed to filter query results:', error)
					publish([], 'failed')
				})
		}, SOURCE_SEARCH_DELAY_MS)

		return () => {
			clearTimeout(timer)
			controller.abort()
		}
	}, [result, filterText])

	const { filteredRows, filterTime } = useMemo(() => {
		if (!result || (result.rowSource && !filterText)) {
			return { filteredRows: [] as Record<string, unknown>[], filterTime: 0 }
		}
		if (result.rowSource) {
			const rows = sourceSearch?.result === result ? sourceSearch.rows : []
			return { filteredRows: rows, filterTime: 0 }
		}
		const start = performance.now()
		const rows = filterResultRows(Array.from(loadedRows.values()), filterText)
		const end = performance.now()
		return { filteredRows: rows, filterTime: (end - start).toFixed(2) }
	}, [result, loadedRows, filterText, sourceSearch])

	const isCurrentSearch = sourceSearch?.result === result && sourceSearch?.text === filterText
	const filterStatus =
		result?.rowSource && filterText
			? isCurrentSearch && sourceSearch?.status === 'failed'
				? 'Filtering failed'
				: isCurrentSearch && sourceSearch?.status === 'done'
					? 'All rows searched'
					: 'Searching all rows…'
			: `${filterTime}ms filtering`

	// The scroll element lives inside the Radix ScrollArea; hold it in state so
	// the virtualizer re-measures once the viewport mounts.
	const [scrollViewport, setScrollViewport] = useState<HTMLDivElement | null>(null)
	const scrollAreaRef = useCallback((node: HTMLDivElement | null) => {
		setScrollViewport(
			node?.querySelector<HTMLDivElement>('[data-radix-scroll-area-viewport]') ?? null
		)
	}, [])

	// Virtualize large result sets — rendering thousands of rows (each wrapped
	// in a context menu) makes big SELECTs unusable.
	const VIRTUALIZE_THRESHOLD = 100
	const visibleRowCount = result?.rowSource && !filterText ? result.rowCount : filteredRows.length
	const shouldVirtualize = viewMode === 'table' && visibleRowCount > VIRTUALIZE_THRESHOLD
	const rowVirtualizer = useVirtualizer({
		count: shouldVirtualize ? visibleRowCount : 0,
		getScrollElement: () => scrollViewport,
		estimateSize: () => 34,
		overscan: 12,
		enabled: shouldVirtualize
	})
	const virtualRows = shouldVirtualize ? rowVirtualizer.getVirtualItems() : null
	const totalVirtualSize = shouldVirtualize ? rowVirtualizer.getTotalSize() : 0
	const topPad = virtualRows && virtualRows.length > 0 ? virtualRows[0].start : 0
	const bottomPad =
		virtualRows && virtualRows.length > 0
			? totalVirtualSize - virtualRows[virtualRows.length - 1].end
			: 0
	const rowIndexesToRender = virtualRows
		? virtualRows.map((vr) => vr.index)
		: Array.from({ length: visibleRowCount }, (_, i) => i)
	const windowStart = virtualRows?.[0]?.index ?? 0
	const windowEnd = virtualRows
		? (virtualRows[virtualRows.length - 1]?.index ?? -1)
		: visibleRowCount - 1

	const requestedBlockRef = useRef<string | null>(null)
	const latestResultRef = useRef(result)
	latestResultRef.current = result
	const windowStartRef = useRef(windowStart)
	windowStartRef.current = windowStart
	const windowEndRef = useRef(windowEnd)
	windowEndRef.current = windowEnd

	useEffect(() => {
		requestedBlockRef.current = null
	}, [result])

	useEffect(() => {
		if (!result?.rowSource || filterText || windowEnd < windowStart) return
		const block = getMissingRowBlock(loadedRows, windowStart, windowEnd, result.rowCount)
		if (!block) return

		const blockKey = `${block.start}:${block.end}`
		if (requestedBlockRef.current === blockKey) return
		requestedBlockRef.current = blockKey

		result.rowSource
			.rows(block)
			.then((rows) => {
				if (latestResultRef.current !== result) return
				if (rows.length === 0) return
				const isFullBlock = rows.length === block.end - block.start
				if (isFullBlock && requestedBlockRef.current === blockKey) {
					requestedBlockRef.current = null
				}
				const currentWindowEnd = windowEndRef.current
				const currentWindowStart = windowStartRef.current
				if (currentWindowEnd >= currentWindowStart) {
					const activeStart = Math.max(0, currentWindowStart - RESULT_WINDOW_MARGIN)
					const activeEnd = currentWindowEnd + RESULT_WINDOW_MARGIN + 1
					if (block.end <= activeStart || block.start >= activeEnd) {
						if (requestedBlockRef.current === blockKey) {
							requestedBlockRef.current = null
						}
						return
					}
				}
				setLoadedRows((current) =>
					mergeLoadedRows(current, block.start, rows, currentWindowStart)
				)
			})
			.catch(() => {
				if (requestedBlockRef.current === blockKey) {
					requestedBlockRef.current = null
				}
			})
	}, [result, filterText, loadedRows, windowStart, windowEnd])

	const startCellEdit = useStableCallback(handleCellDoubleClick)
	const saveCellEdit = useStableCallback(handleSaveCell)

	const changeEditValue = useCallback((value: string) => {
		setEditingCell((current) => (current ? { ...current, value } : current))
	}, [])

	const cancelCellEdit = useCallback(() => {
		isSavingEditRef.current = false
		setEditingCell(null)
	}, [])

	const armRowMenu = useCallback((row: Record<string, unknown>) => {
		armedRowRef.current = row
	}, [])

	function handleTriggerContextMenu(event: React.MouseEvent) {
		const armed = armedRowRef.current
		armedRowRef.current = null
		if (!armed) {
			event.preventDefault()
			return
		}
		setMenuRow(armed)
	}

	// Reset filter if hidden
	useEffect(() => {
		if (!showFilter) setFilterText('')
	}, [showFilter])

	return (
		<div className='flex flex-col h-full bg-background'>
			<div className='flex items-center justify-between h-8 px-2 border-b border-sidebar-border bg-sidebar-accent/30 shrink-0'>
				<div className='flex items-center gap-0.5'>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant='ghost'
								size='icon'
								className={cn(
									'h-6 w-6',
									viewMode === 'table'
										? 'bg-sidebar-accent text-sidebar-foreground'
										: 'text-muted-foreground hover:text-sidebar-foreground'
								)}
								onClick={() => onViewModeChange('table')}
								aria-label='Table view'
							>
								<Table2 className='h-3.5 w-3.5' />
							</Button>
						</TooltipTrigger>
						<TooltipContent>Table view</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant='ghost'
								size='icon'
								className={cn(
									'h-6 w-6',
									viewMode === 'json'
										? 'bg-sidebar-accent text-sidebar-foreground'
										: 'text-muted-foreground hover:text-sidebar-foreground'
								)}
								onClick={() => onViewModeChange('json')}
								aria-label='JSON view'
							>
								<Braces className='h-3.5 w-3.5' />
							</Button>
						</TooltipTrigger>
						<TooltipContent>JSON view</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant='ghost'
								size='icon'
								className={cn(
									'h-6 w-6',
									viewMode === 'chart'
										? 'bg-sidebar-accent text-sidebar-foreground'
										: 'text-muted-foreground hover:text-sidebar-foreground'
								)}
								onClick={() => onViewModeChange('chart')}
								aria-label='Chart view'
							>
								<BarChart3 className='h-3.5 w-3.5' />
							</Button>
						</TooltipTrigger>
						<TooltipContent>Chart view</TooltipContent>
					</Tooltip>
					{isExecuting ? (
						<span
							className={cn(
								'ml-1.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
								isSlowQuery
									? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
									: 'border-border bg-muted/60 text-muted-foreground'
							)}
						>
							<Loader2 className='h-3 w-3 animate-spin' />
							{isSlowQuery ? 'Still running (30s+)...' : 'Running...'}
						</span>
					) : isCancelled ? (
						<span className='ml-1.5 inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground'>
							<Ban className='h-3 w-3' />
							Cancelled
						</span>
					) : result && !result.error ? (
						<span className='ml-1.5 inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600 dark:text-emerald-400'>
							<CircleCheck className='h-3 w-3' />
							Success
						</span>
					) : null}
					{isExecuting && isSlowQuery && onCancel && (
						<Button
							type='button'
							variant='ghost'
							size='sm'
							onClick={onCancel}
							className='ml-1 h-5 px-1.5 text-[11px] text-amber-700 hover:bg-amber-500/15 dark:text-amber-300'
						>
							Cancel
						</Button>
					)}
				</div>

				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							className='h-6 w-6 text-muted-foreground hover:text-sidebar-foreground'
							onClick={onExport}
							disabled={!result || result.rows.length === 0 || masked}
							aria-label='Export results'
						>
							<Download className='h-3.5 w-3.5' />
						</Button>
					</TooltipTrigger>
					<TooltipContent>Export results</TooltipContent>
				</Tooltip>
			</div>

			{isExecuting && result && (
				<div
					role='status'
					className={cn(
						'flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs shrink-0',
						isSlowQuery
							? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
							: 'border-sidebar-border bg-muted/40 text-muted-foreground'
					)}
				>
					<span className='inline-flex items-center gap-1.5'>
						<Loader2 className='h-3.5 w-3.5 animate-spin shrink-0' />
						{isSlowQuery
							? 'Still running after 30s. The database may be waking up or scanning a large table. The previous results stay here until it finishes.'
							: 'Running query. The previous results stay here until it finishes.'}
					</span>
					{onCancel && (
						<Button
							type='button'
							variant='outline'
							size='sm'
							onClick={onCancel}
							className='h-6 shrink-0 px-2 text-xs'
						>
							Cancel
						</Button>
					)}
				</div>
			)}

			<div className='flex-1 overflow-hidden'>
				{!result ? (
					isExecuting ? (
						<div
							role='status'
							className='flex flex-col items-center justify-center gap-2.5 h-full p-4 text-center'
						>
							<Loader2 className='h-5 w-5 animate-spin text-muted-foreground' />
							<div className='space-y-1 max-w-md'>
								<p className='text-sm font-medium text-foreground'>
									{isSlowQuery
										? 'Still running after 30s...'
										: 'Running query...'}
								</p>
								{isSlowQuery && (
									<p className='text-xs text-muted-foreground'>
										The database may be waking up or scanning a large table. You
										can keep waiting or cancel.
									</p>
								)}
							</div>
							{onCancel && (
								<Button
									type='button'
									variant='outline'
									size='sm'
									onClick={onCancel}
									className='h-7 px-3 text-xs'
								>
									Cancel query
								</Button>
							)}
						</div>
					) : (
						<EmptyState
							size='sm'
							headingLevel='h3'
							loop
							illustration={<RecordIllustration />}
							title='No results yet'
							description='Run a query to see results here.'
						/>
					)
				) : isCancelled ? (
					<div
						role='status'
						className='flex flex-col items-center justify-center h-full p-4 text-muted-foreground'
					>
						<div className='inline-flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3.5 py-2 text-muted-foreground'>
							<Ban className='h-4 w-4 shrink-0' />
							<span className='text-sm'>Query cancelled.</span>
						</div>
					</div>
				) : result.error ? (
					<div className='flex items-center justify-center h-full p-4'>
						<div className='flex flex-col gap-2 max-w-lg'>
							<div className='text-destructive-text text-sm font-mono bg-destructive/10 px-4 py-3 rounded-md border border-destructive/20'>
								{result.error}
							</div>
							{query?.trim() && !settings.hideAi && (
								<Button
									variant='outline'
									size='sm'
									className='h-7 gap-1.5 self-start text-xs'
									onClick={function () {
										askAi(buildFixErrorPrompt(query, result.error ?? ''))
									}}
								>
									<Sparkles className='h-3.5 w-3.5' />
									Fix with AI
								</Button>
							)}
						</div>
					</div>
				) : isExplainQuery(result.executedQuery) ? (
					<QueryPlanPanel result={result} />
				) : viewMode === 'chart' ? (
					<Suspense fallback={null}>
						<ResultChartPanel
							columns={result.columns.map(function (column) {
								const definition = result.columnDefinitions?.find(function (item) {
									return item.name === column
								})
								return { name: column, type: definition?.type }
							})}
							rows={result.rows}
							config={chartConfig}
							onConfigChange={onChartConfigChange}
							title='Query chart'
						/>
					</Suspense>
				) : result.rows.length === 0 ? (
					<div className='flex flex-col items-center justify-center h-full text-muted-foreground'>
						<div className='inline-flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-600 dark:text-emerald-400'>
							<CircleCheck className='h-4 w-4' />
							<span className='text-sm'>
								{successMessage || 'Statement executed successfully.'}
							</span>
						</div>
					</div>
				) : viewMode === 'json' ? (
					<div className='relative h-full w-full'>
						<Suspense fallback={<div className='h-full w-full bg-editor' />}>
							<Editor
								height='100%'
								defaultLanguage='json'
								value={resultJsonText}
								theme='vs-dark'
								onMount={(editor, monaco) => {
									remeasureMonacoFonts(monaco)
									editor.onDidDispose(
										layoutWhileVisible(editor, editor.getContainerDomNode())
									)
								}}
								options={{
									readOnly: true,
									minimap: { enabled: false },
									fontSize: 13,
									lineNumbers: 'on',
									scrollBeyondLastLine: false,
									automaticLayout: false,
									tabSize: 2,
									folding: true,
									wordWrap: 'on',
									padding: { top: 12, bottom: 12 },
									renderLineHighlight: 'none',
									fontFamily: "'JetBrains Mono', 'Fira Code', monospace"
								}}
							/>
						</Suspense>
						<Button
							variant='ghost'
							size='icon'
							className='absolute top-2 right-2 h-7 w-7 bg-background/80 backdrop-blur-xs border border-border hover:bg-background'
							onClick={() => {
								copyResultJson().catch((error) => {
									console.error('Failed to copy query results:', error)
								})
							}}
							title='Copy JSON'
						>
							<Copy className='h-3.5 w-3.5' />
						</Button>
					</div>
				) : (
					<div className='flex flex-col h-full'>
						{showFilter && (
							<div className='p-2 border-b border-sidebar-border bg-sidebar-accent/10'>
								<Input
									placeholder='Filter results...'
									value={filterText}
									onChange={(e) => setFilterText(e.target.value)}
									className='h-7 text-xs'
									autoFocus
								/>
							</div>
						)}
						<ScrollArea ref={scrollAreaRef} className='flex-1'>
							<ContextMenu>
								<ContextMenuTrigger
									asChild
									onContextMenu={handleTriggerContextMenu}
								>
									<table data-query-results className='w-full text-sm'>
										<thead className='sticky top-0 bg-sidebar-accent z-10'>
											<tr>
												<th className='w-8 px-2 py-1.5 text-center text-muted-foreground border-b border-r border-sidebar-border'>
													#
												</th>
												{result.columns.map((col) => (
													<th
														key={col}
														className='px-3 py-1.5 text-left font-medium text-sidebar-foreground border-b border-r border-sidebar-border last:border-r-0 whitespace-nowrap'
													>
														{col}
													</th>
												))}
											</tr>
										</thead>
										<tbody>
											{topPad > 0 && (
												<tr style={{ height: topPad }}>
													<td colSpan={result.columns.length + 1} />
												</tr>
											)}
											{rowIndexesToRender.map((rowIndex) => {
												const row =
													result.rowSource && !filterText
														? loadedRows.get(rowIndex)
														: filteredRows[rowIndex]
												if (!row) {
													return (
														<tr key={rowIndex} className='h-[34px]'>
															<td
																colSpan={result.columns.length + 1}
															/>
														</tr>
													)
												}
												const isEditingRow = editingCell?.rowData === row
												return (
													<ResultRow
														key={rowIndex}
														row={row}
														rowIndex={rowIndex}
														columns={result.columns}
														columnDefinitions={rowColumnDefinitions}
														isMutable={mutationContext !== null}
														masked={masked}
														editingColumn={
															isEditingRow ? editingCell.column : null
														}
														editingValue={
															isEditingRow ? editingCell.value : ''
														}
														isEditingMultiline={
															isEditingRow &&
															hasLineBreak(editingCell.originalText)
														}
														inputRef={inputRef}
														onArmContextMenu={armRowMenu}
														onStartEdit={startCellEdit}
														onEditValueChange={changeEditValue}
														onSaveEdit={saveCellEdit}
														onCancelEdit={cancelCellEdit}
													/>
												)
											})}
											{bottomPad > 0 && (
												<tr style={{ height: bottomPad }}>
													<td colSpan={result.columns.length + 1} />
												</tr>
											)}
										</tbody>
									</table>
								</ContextMenuTrigger>
								<ContextMenuContent>
									{menuRow ? (
										<>
											<ContextMenuItem
												disabled={masked}
												onClick={() => {
													if (masked) return
													navigator.clipboard.writeText(
														JSON.stringify(menuRow, null, 2)
													)
												}}
											>
												<Copy />
												Copy Row JSON
											</ContextMenuItem>
											<ContextMenuSeparator />
											<ContextMenuItem
												disabled={!mutationContext || masked}
												variant='destructive'
												onClick={() => handleDeleteRow(menuRow)}
											>
												<Trash2 />
												Delete Row
											</ContextMenuItem>
										</>
									) : null}
								</ContextMenuContent>
							</ContextMenu>
						</ScrollArea>
					</div>
				)}
			</div>

			{result && !result.error && !isCancelled && (
				<div className='flex items-center justify-between gap-3 px-2 py-1.5 border-t border-sidebar-border bg-sidebar-accent/20 shrink-0 text-xs'>
					<div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground'>
						<span>
							{successMessage}{' '}
							{(filterText || !result.rowSource) &&
							filteredRows.length !== result.rowCount
								? `${filteredRows.length} / `
								: ''}
							{result.rowCount} row{result.rowCount !== 1 ? 's' : ''} •{' '}
							{result.executionTime}ms backend • {filterStatus}
						</span>
						{(sourceTable || result.sourceTable) && (
							<span className='inline-flex items-center gap-1.5 rounded-md border border-sidebar-border bg-sidebar-accent/40 px-2 py-0.5 text-muted-foreground transition-all duration-300'>
								<Database className='h-3 w-3 shrink-0' />
								<span className='font-mono text-[11px]'>
									{sourceTable || result.sourceTable}
								</span>
								<span className='font-mono text-[11px]'>:</span>
								{asyncRowCount.isLoading ? (
									<span className='async-count-shimmer inline-block h-3 w-10 rounded-sm' />
								) : asyncRowCount.count !== null ? (
									<span className='async-count-reveal font-mono text-[11px] font-medium text-foreground'>
										{asyncRowCount.count.toLocaleString()}
									</span>
								) : (
									<span className='font-mono text-[11px] opacity-50'>~</span>
								)}
								<span className='text-[10px] opacity-60'>rows</span>
							</span>
						)}
					</div>
					{mutationDisabledReason && result.rows.length > 0 && (
						<span className='shrink-0 text-[11px] text-muted-foreground'>
							{mutationDisabledReason}
						</span>
					)}
				</div>
			)}

			<AlertDialog
				open={rowToDelete !== null}
				onOpenChange={(open) => !open && setRowToDelete(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete Row?</AlertDialogTitle>
						<AlertDialogDescription>
							This action cannot be undone. This will permanently delete the selected
							row.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={(e) => {
								e.preventDefault()
								if (rowToDelete !== null) {
									performDeleteRow(rowToDelete)
								}
							}}
							className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
						>
							Delete
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	)
})
