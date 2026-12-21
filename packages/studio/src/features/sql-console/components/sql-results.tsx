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
import {
	lazy,
	memo,
	Suspense,
	useState,
	useRef,
	useEffect,
	useLayoutEffect,
	useMemo,
	useCallback
} from 'react'
import type React from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { collectQueryRows } from '@studio/core/data-provider/query-row-source'
import { RowChangedError, useAdapter, useDataMutation } from '@studio/core/data-provider'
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
import type { DatabaseType } from '@studio/features/connections/types'
import type { ExactValue, JsonValue, PostgresTarget } from '@studio/lib/bindings'
import type { ColumnDefinition } from '@studio/features/database-studio/types'
import { inferColumnDefinitions } from '../lib/infer-column-definitions'
import { normalizeValueForInsert } from '@studio/features/database-studio/utils/studio-data'
import { filterResultRows, searchRowSource } from '../lib/filter-result-rows'
import {
	originalIndex,
	patchQueryResultCell,
	resultOverlay,
	setResultRowDeleted
} from '../lib/patch-query-result'
import { RESULT_WINDOW_MARGIN, getMissingRowBlock, mergeLoadedRows } from '../lib/result-window'
import { writeResultDelete, writeResultEdit } from '../lib/result-write-queue'
import {
	buildResultWrite,
	checkResultRelation,
	previousCellValue,
	resolveMutationPrimaryKey,
	resultRowKey,
	type RelationCheck
} from '../mutation-primary-key'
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
	tabId?: string
	databaseType?: DatabaseType
	currentDatabase?: string
	showFilter?: boolean
	onPatchResult?: (
		tabId: string,
		targetResult: SqlQueryResult,
		updater: (current: SqlQueryResult) => SqlQueryResult
	) => void
	/** False once the tab is closed or runs a new query, so edits of its old result are not sent anymore. */
	isResultCurrent?: (tabId: string, targetResult: SqlQueryResult) => boolean | undefined
	sourceTable?: string
	query?: string
	schemaTables?: TableInfo[]
}

type RowTarget = { index: number; row: Record<string, unknown> }

type VerifiedRowTarget = RowTarget & { key: ExactValue; postgres: PostgresTarget | null }

type EditingCell = {
	index: number
	key: ExactValue
	postgres: PostgresTarget | null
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

const relationChecks = new WeakMap<
	SqlQueryResult,
	{ tableName: string; check: Promise<RelationCheck> }
>()

type ResultSessionKey = string | SqlQueryResult

type SourceSearch = {
	resultKey: ResultSessionKey
	text: string
	offsets: number[]
	rows: Record<string, unknown>[]
	status: 'searching' | 'done' | 'failed'
}

const SOURCE_SEARCH_DELAY_MS = 200
const UNSAFE_KEY_REASON =
	'The primary key of this row is not shown exactly as stored, so the row is read-only.'

type ResultRowProps = {
	row: Record<string, unknown>
	rowIndex: number
	originalOffset: number
	keyColumn?: string
	columns: string[]
	columnDefinitions: ColumnDefinition[]
	editableColumns: ReadonlySet<string> | null
	hasUnsafeKey: boolean
	masked: boolean
	editingColumn: string | null
	editingValue: string
	isEditingMultiline: boolean
	inputRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement>
	onArmContextMenu: (target: RowTarget) => void
	onStartEdit: (
		index: number,
		row: Record<string, unknown>,
		column: string,
		value: unknown
	) => void
	onEditValueChange: (value: string) => void
	onSaveEdit: () => void
	onCancelEdit: () => void
}

const ResultRow = memo(function ResultRow({
	row,
	rowIndex,
	originalOffset,
	keyColumn,
	columns,
	columnDefinitions,
	editableColumns,
	hasUnsafeKey,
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
			onContextMenu={() => onArmContextMenu({ row, index: originalOffset })}
		>
			<td className='px-2 py-1.5 text-center text-xs text-muted-foreground border-b border-r border-sidebar-border group-hover:bg-sidebar-accent'>
				{rowIndex + 1}
			</td>
			{columns.map((col, colIndex) => {
				const isEditing = !masked && editingColumn === col
				const isFloatingEditor = isEditing && isEditingMultiline
				const isCellEditable =
					!masked && editableColumns !== null && editableColumns.has(col)
				const cellValue = row[col]

				return (
					<td
						key={col}
						tabIndex={isCellEditable && !isEditing ? 0 : undefined}
						className={cn(
							'px-3 py-1.5 text-sidebar-foreground border-b border-r border-sidebar-border last:border-r-0 font-mono whitespace-nowrap relative min-h-[30px]',
							isCellEditable ? 'cursor-cell focus-visible:bg-focus' : 'cursor-default'
						)}
						onDoubleClick={() => {
							if (!isCellEditable || isEditing) return
							onStartEdit(originalOffset, row, col, cellValue)
						}}
						onKeyDown={(e) => {
							if (!isCellEditable || isEditing) return
							if (e.target !== e.currentTarget) return
							if (e.key === 'Enter' || e.key === 'F2') {
								e.preventDefault()
								onStartEdit(originalOffset, row, col, cellValue)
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
									title={
										col === keyColumn
											? formatCellTitle(cellValue) +
												' · ' +
												(hasUnsafeKey
													? UNSAFE_KEY_REASON
													: 'Primary keys are read-only because they identify the row for edits and deletes.')
											: formatCellTitle(cellValue)
									}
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
	result: propResult,
	isExecuting = false,
	isSlowQuery = false,
	onCancel,
	viewMode,
	onViewModeChange,
	onExport,
	chartConfig,
	onChartConfigChange,
	connectionId,
	tabId,
	databaseType,
	currentDatabase,
	showFilter,
	onPatchResult,
	isResultCurrent,
	sourceTable,
	query,
	schemaTables
}: Props) {
	const [localResultOverride, setLocalResultOverride] = useState<{
		baseResult: SqlQueryResult
		patched: SqlQueryResult
	} | null>(null)
	const result =
		!(onPatchResult && tabId) && propResult && localResultOverride?.baseResult === propResult
			? localResultOverride.patched
			: propResult
	const resultKey: ResultSessionKey | null = propResult
		? (propResult.resultId ?? propResult)
		: null

	const isCancelled = Boolean(result?.cancelled || result?.error === 'Query cancelled')
	const asyncRowCount = useAsyncRowCount(
		connectionId,
		sourceTable || result?.sourceTable,
		!!result && !result.error && !isCancelled && result.queryType === 'SELECT'
	)
	const overlay = useMemo(() => (result ? resultOverlay(result) : null), [result])
	const base = overlay?.base
	const adapter = useAdapter()
	const { writeResultRow } = useDataMutation()
	const { settings } = useSettings()
	const masked = settings.privacyMaskData
	const { toast } = useToast()
	const [editingCell, setEditingCell] = useState<EditingCell | null>(null)
	const [filterText, setFilterText] = useState('')
	const [sourceSearch, setSourceSearch] = useState<SourceSearch | null>(null)
	const [rowToDelete, setRowToDelete] = useState<VerifiedRowTarget | null>(null)
	const initialRows = useMemo(() => {
		const rows = new Map<number, Record<string, unknown>>()
		if (base?.rowSource) {
			for (let index = 0; index < base.rows.length; index++) rows.set(index, base.rows[index])
		}
		return rows
	}, [base])
	const [windowRows, setWindowRows] = useState<{
		base: SqlQueryResult
		rows: typeof initialRows
	} | null>(null)
	const loadedRows = windowRows && windowRows.base === base ? windowRows.rows : initialRows
	const [menuRow, setMenuRow] = useState<RowTarget | null>(null)
	const armedRowRef = useRef<RowTarget | null>(null)
	const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
	const isSavingEditRef = useRef(false)
	const attempt = useRef(0)
	const [relationFailure, setRelationFailure] = useState<{
		base: SqlQueryResult
		reason: string
	} | null>(null)
	const latestResultKeyRef = useRef<ResultSessionKey | null>(resultKey)
	latestResultKeyRef.current = resultKey
	useEffect(() => {
		if (editingCell && inputRef.current) {
			inputRef.current.focus()
		}
	}, [editingCell])

	useLayoutEffect(() => {
		armedRowRef.current = null
		setLocalResultOverride(null)
		setWindowRows(null)
		isSavingEditRef.current = false
	}, [resultKey, base])

	const successMessage = useMemo(() => {
		if (!result || result.error || isCancelled) return null

		if (result.queryType === 'SELECT') {
			return result.rowCount === 0 ? 'Query returned 0 rows.' : 'Query executed successfully.'
		}

		const affected = result.affectedRows ?? result.rowCount
		if (typeof affected === 'number' && affected >= 0) {
			return `Statement executed successfully. ${affected} row${affected !== 1 ? 's' : ''} affected.`
		}

		return 'Statement executed successfully.'
	}, [result, isCancelled])

	const [json, setJson] = useState<{
		result: SqlQueryResult
		masked: boolean
		text: string
	} | null>(null)
	useEffect(() => {
		if (!result || viewMode !== 'json') {
			setJson(null)
			return
		}
		let active = true
		collectQueryRows(result)
			.then((rows) => {
				if (active)
					setJson({
						result,
						masked,
						text: JSON.stringify(masked ? maskRowsForJson(rows) : rows, null, 2)
					})
			})
			.catch((error: unknown) => {
				if (active)
					toast({
						title: 'Failed to load JSON',
						description:
							error instanceof Error ? error.message : 'Failed to read query rows.',
						variant: 'destructive'
					})
			})
		return () => {
			active = false
		}
	}, [result, viewMode, masked, toast])
	const resultJsonText = json && json.result === result && json.masked === masked ? json.text : ''

	const rowColumnDefinitions = useMemo(() => {
		if (!base) return []
		const definitions = inferColumnDefinitions(base.columns, base.rows, base.columnDefinitions)
		return base.columns.map(
			(name): ColumnDefinition =>
				definitions.get(name) ?? { name, type: 'text', nullable: true, primaryKey: false }
		)
	}, [base])

	function normalizeCellValue(columnName: string, value: string, shown: unknown): unknown {
		const word = value.trim().toLowerCase()
		if (typeof shown === 'boolean' && (word === 'true' || word === 'false'))
			return word === 'true'
		const column = result?.columnDefinitions?.find(function (definition) {
			return definition.name === columnName
		})
		if (!column) return value

		return normalizeValueForInsert({ ...column, type: column.type ?? '' }, value)
	}

	const primaryKeyResolution = useMemo(() => {
		if (!base) return null
		if (!(base.databaseType ?? databaseType))
			return { kind: 'disabled' as const, reason: 'The query dialect is unknown.' }
		return resolveMutationPrimaryKey({
			columnDefinitions: base.columnDefinitions,
			executedQuery: base.executedQuery,
			databaseType: base.databaseType ?? databaseType,
			currentDatabase,
			resultColumns: base.columns,
			schemaTables: schemaTables ?? []
		})
	}, [base, databaseType, currentDatabase, schemaTables])
	const mutationDisabledReason = !connectionId
		? 'Connect to a database to enable row mutations.'
		: base?.connectionId && connectionId !== base.connectionId
			? 'Switch back to the connection that ran this query to edit results.'
			: primaryKeyResolution?.kind === 'disabled'
				? primaryKeyResolution.reason
				: relationFailure && relationFailure.base === base
					? relationFailure.reason
					: null
	const mutationContext =
		!isExecuting &&
		!isCancelled &&
		!result?.error &&
		!mutationDisabledReason &&
		primaryKeyResolution?.kind === 'ok'
			? primaryKeyResolution
			: null
	const editableColumnSet = useMemo(
		() => (mutationContext ? new Set(Object.keys(mutationContext.editableColumns)) : null),
		[mutationContext]
	)
	useLayoutEffect(() => {
		setEditingCell(null)
		setRowToDelete(null)
		setMenuRow(null)
		attempt.current++
		return () => {
			attempt.current++
		}
	}, [
		base,
		connectionId,
		masked,
		mutationContext?.tableName,
		mutationContext?.key.name,
		mutationContext?.name
	])
	const activeContext = useRef(mutationContext)
	activeContext.current = masked ? null : mutationContext
	const activeConnection = useRef(connectionId)
	activeConnection.current = connectionId

	function withVerifiedRow(
		{ index, row }: RowTarget,
		action: (key: ExactValue, postgres: PostgresTarget | null) => void
	) {
		if (!base || !connectionId || !mutationContext || masked) return
		const key = resultRowKey(mutationContext, row, index)
		if (!key) return
		const ticket = ++attempt.current
		if (!mutationContext.postgres) {
			action(key, null)
			return
		}
		let entry = relationChecks.get(base)
		if (!entry) {
			entry = {
				tableName: mutationContext.tableName,
				check: checkResultRelation(adapter, connectionId, mutationContext)
			}
			relationChecks.set(base, entry)
		}
		if (entry.tableName !== mutationContext.tableName) {
			setRelationFailure({
				base,
				reason: 'The loaded table has changed. Run the query again before editing.'
			})
			return
		}
		entry.check.then((check) => {
			if (
				ticket !== attempt.current ||
				latestResultKeyRef.current !== resultKey ||
				activeConnection.current !== connectionId ||
				activeContext.current !== mutationContext
			)
				return
			if (check.ok) action(key, check.postgres)
			else setRelationFailure({ base, reason: check.reason })
		})
	}

	function isStillCurrent(capturedTabId: string | undefined, capturedResult: SqlQueryResult) {
		if (isResultCurrent && capturedTabId)
			return isResultCurrent(capturedTabId, capturedResult) === true
		return latestResultKeyRef.current === (capturedResult.resultId ?? capturedResult)
	}

	function reportWriteFailure(title: string, error: unknown) {
		toast({
			title,
			description: error instanceof Error ? error.message : 'An error occurred',
			variant: 'destructive'
		})
	}

	function reportDroppedWrite(title: string) {
		toast({
			title,
			description: 'The tab was closed or a new query started before it was sent.',
			variant: 'destructive'
		})
	}

	function applyResultUpdate(
		capturedTabId: string | undefined,
		capturedBaseResult: SqlQueryResult,
		updater: (current: SqlQueryResult) => SqlQueryResult
	) {
		if (onPatchResult && capturedTabId) {
			onPatchResult(capturedTabId, capturedBaseResult, updater)
			return
		}
		if (latestResultKeyRef.current !== (capturedBaseResult.resultId ?? capturedBaseResult))
			return
		setLocalResultOverride((current) => {
			const base =
				current?.baseResult === capturedBaseResult ? current.patched : capturedBaseResult
			return {
				baseResult: capturedBaseResult,
				patched: updater(base)
			}
		})
	}

	function handleCellDoubleClick(
		index: number,
		rowData: Record<string, unknown>,
		column: string,
		value: unknown
	) {
		if (!editableColumnSet?.has(column)) return
		withVerifiedRow({ index, row: rowData }, (key, postgres) => {
			isSavingEditRef.current = false
			setEditingCell({
				index,
				key,
				postgres,
				rowData,
				column,
				originalValue: value,
				originalText: toEditText(value),
				value: toEditText(value)
			})
		})
	}

	async function handleSaveCell() {
		if (
			!editingCell ||
			!result ||
			!propResult ||
			!resultKey ||
			!connectionId ||
			!mutationContext
		) {
			return
		}
		if (isSavingEditRef.current) return
		const editedText = keepLineBreaks(editingCell.value, editingCell.originalText)
		if (editedText === editingCell.originalText) {
			setEditingCell(null)
			return
		}

		const { index, key, postgres, rowData: row, column, originalText } = editingCell
		const resultColumn = mutationContext.editableColumns[column]
		if (masked || !resultColumn) {
			setEditingCell(null)
			return
		}

		const originalValue = overlay ? overlay.read(index, row)[column] : editingCell.originalValue
		const normalizedNewValue = normalizeCellValue(column, editedText, originalValue)
		if (areValuesEqual(originalValue, normalizedNewValue)) {
			setEditingCell(null)
			return
		}

		isSavingEditRef.current = true
		const capturedTabId = tabId
		const capturedBaseResult = propResult
		const capturedResultKey = resultKey
		const context = mutationContext
		setEditingCell((current) => (current === editingCell ? null : current))
		const outcome = await writeResultEdit({
			result,
			index,
			column,
			previous: originalValue,
			value: normalizedNewValue,
			isCurrent: () => isStillCurrent(capturedTabId, capturedBaseResult),
			paint: (value) =>
				applyResultUpdate(capturedTabId, capturedBaseResult, (current) =>
					patchQueryResultCell(current, index, row, column, value)
				),
			send: (previous) =>
				writeResultRow.mutateAsync({
					connectionId,
					tableName: context.tableName,
					write: buildResultWrite(context, postgres, key, {
						column: resultColumn.name,
						value: normalizedNewValue as JsonValue,
						previous: previousCellValue(context, resultColumn, index, previous)
					})
				})
		})
		isSavingEditRef.current = false

		if (outcome.status === 'dropped' && !outcome.superseded)
			reportDroppedWrite('Edit not saved')
		if (outcome.status !== 'failed') return
		if (
			outcome.canRetry &&
			!(outcome.error instanceof RowChangedError) &&
			latestResultKeyRef.current === capturedResultKey &&
			activeContext.current === context
		) {
			setEditingCell(
				(current) =>
					current ?? {
						...editingCell,
						originalValue: outcome.confirmed,
						originalText,
						value: editedText
					}
			)
		}
		reportWriteFailure('Failed to update cell', outcome.error)
	}

	function handleDeleteRow(target: RowTarget) {
		withVerifiedRow(target, (key, postgres) => {
			const row = { ...target, key, postgres }
			if (settings.confirmBeforeDelete) setRowToDelete(row)
			else void performDeleteRow(row)
		})
	}

	async function performDeleteRow({ index, key, postgres }: VerifiedRowTarget) {
		if (!result || !propResult || !connectionId || !mutationContext || masked) return
		const capturedTabId = tabId
		const capturedResult = propResult
		const context = mutationContext
		setRowToDelete(null)
		setEditingCell((current) => (current?.index === index ? null : current))
		const outcome = await writeResultDelete({
			result,
			index,
			isCurrent: () => isStillCurrent(capturedTabId, capturedResult),
			setHidden: (hidden) =>
				applyResultUpdate(capturedTabId, capturedResult, (current) =>
					setResultRowDeleted(current, index, hidden)
				),
			send: () =>
				writeResultRow.mutateAsync({
					connectionId,
					tableName: context.tableName,
					write: buildResultWrite(context, postgres, key)
				})
		})
		if (outcome.status === 'dropped') reportDroppedWrite('Row not deleted')
		if (outcome.status === 'failed') reportWriteFailure('Failed to delete row', outcome.error)
	}

	const overlayRef = useRef(overlay)
	overlayRef.current = overlay
	useEffect(() => {
		const source = base?.rowSource
		const offsets: number[] = []
		if (!resultKey || !source || !filterText) {
			setSourceSearch(null)
			return
		}

		const controller = new AbortController()
		function publish(rows: Record<string, unknown>[], status: SourceSearch['status']) {
			if (controller.signal.aborted || !resultKey) return
			setSourceSearch({
				resultKey,
				text: filterText,
				rows,
				offsets: offsets.slice(0, rows.length),
				status
			})
		}

		const timer = setTimeout(() => {
			searchRowSource(
				source,
				filterText,
				controller.signal,
				(rows) => publish(rows, 'searching'),
				offsets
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
	}, [resultKey, filterText, base])

	const { filteredRows, offsets, filterTime } = useMemo(() => {
		if (!filterText || !base) return { filteredRows: [], offsets: [], filterTime: 0 }
		if (base.rowSource) {
			const current =
				sourceSearch?.resultKey === resultKey && sourceSearch.text === filterText
					? sourceSearch
					: null
			return {
				filteredRows: current?.rows ?? [],
				offsets: current?.offsets ?? [],
				filterTime: 0
			}
		}
		const start = performance.now()
		const offsets: number[] = []
		const filteredRows = filterResultRows(base.rows, filterText, offsets)
		return { filteredRows, offsets, filterTime: (performance.now() - start).toFixed(2) }
	}, [base, resultKey, filterText, sourceSearch])
	const matches = useMemo(
		() => (filterText && overlay ? overlay.filtered(offsets, filterText) : null),
		[filterText, offsets, overlay]
	)
	const deleted = overlay?.deleted ?? []

	const isCurrentSearch =
		sourceSearch?.resultKey === resultKey && sourceSearch?.text === filterText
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
	const visibleRowCount = filterText
		? (matches?.count ?? 0)
		: result?.columns.length
			? result.rowCount
			: 0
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
	const rowIndexesToRender =
		viewMode !== 'table'
			? []
			: virtualRows
				? virtualRows.map((vr) => vr.index)
				: Array.from({ length: visibleRowCount }, (_, i) => i)
	const windowStart = originalIndex(virtualRows?.[0]?.index ?? 0, deleted)
	const windowEnd = originalIndex(
		virtualRows ? (virtualRows[virtualRows.length - 1]?.index ?? -1) : visibleRowCount - 1,
		deleted
	)

	const requestedBlockRef = useRef<string | null>(null)
	const windowStartRef = useRef(windowStart)
	windowStartRef.current = windowStart
	const windowEndRef = useRef(windowEnd)
	windowEndRef.current = windowEnd

	useEffect(() => {
		requestedBlockRef.current = null
	}, [resultKey])

	useEffect(() => {
		if (
			viewMode !== 'table' ||
			!base?.rowSource ||
			!resultKey ||
			filterText ||
			windowEnd < windowStart
		)
			return
		const block = getMissingRowBlock(loadedRows, windowStart, windowEnd, base.rowCount)
		if (!block) return

		const blockKey = `${block.start}:${block.end}`
		if (requestedBlockRef.current === blockKey) return
		requestedBlockRef.current = blockKey

		const capturedResultKey = resultKey
		base.rowSource
			.rows(block)
			.then((rows) => {
				if (
					latestResultKeyRef.current !== capturedResultKey ||
					overlayRef.current?.base !== base
				)
					return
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
				setWindowRows((current) => ({
					base,
					rows: mergeLoadedRows(
						current?.base === base ? current.rows : initialRows,
						block.start,
						rows,
						currentWindowStart
					)
				}))
			})
			.catch((error: unknown) => {
				if (overlayRef.current?.base !== base) return
				toast({
					title: 'Failed to load query rows',
					description:
						error instanceof Error ? error.message : 'Could not load this page.',
					variant: 'destructive'
				})
				if (requestedBlockRef.current === blockKey) {
					requestedBlockRef.current = null
				}
			})
	}, [
		base,
		resultKey,
		filterText,
		loadedRows,
		windowStart,
		windowEnd,
		viewMode,
		initialRows,
		toast
	])

	const startCellEdit = useStableCallback(handleCellDoubleClick)
	const saveCellEdit = useStableCallback(handleSaveCell)

	const changeEditValue = useCallback((value: string) => {
		setEditingCell((current) => (current ? { ...current, value } : current))
	}, [])

	const cancelCellEdit = useCallback(() => {
		isSavingEditRef.current = false
		setEditingCell(null)
	}, [])

	const armRowMenu = useCallback((row: RowTarget) => {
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
							disabled={
								!result || result.rowCount === 0 || !result.columns.length || masked
							}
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
				) : result.rowCount === 0 || !result.columns.length ? (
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
								navigator.clipboard.writeText(resultJsonText).catch((error) => {
									console.error('Failed to copy query results:', error)
								})
							}}
							disabled={!resultJsonText}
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
												const match = matches?.at(rowIndex)
												const index = match
													? match.index
													: originalIndex(rowIndex, deleted)
												const raw = match
													? filteredRows[match.position]
													: base?.rowSource
														? loadedRows.get(index)
														: base?.rows[index]
												const row = overlay?.patches.get(index) ?? raw
												if (!row) {
													return (
														<tr key={rowIndex} className='h-[34px]'>
															<td
																colSpan={result.columns.length + 1}
															/>
														</tr>
													)
												}
												const isEditingRow =
													editingCell !== null &&
													editingCell.index === index
												const hasUnsafeKey =
													mutationContext !== null &&
													!resultRowKey(mutationContext, row, index)
												return (
													<ResultRow
														key={rowIndex}
														row={row}
														rowIndex={rowIndex}
														originalOffset={index}
														keyColumn={
															primaryKeyResolution?.kind === 'ok'
																? primaryKeyResolution.name
																: undefined
														}
														columns={result.columns}
														columnDefinitions={rowColumnDefinitions}
														editableColumns={
															hasUnsafeKey ? null : editableColumnSet
														}
														hasUnsafeKey={hasUnsafeKey}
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
														JSON.stringify(menuRow.row, null, 2)
													)
												}}
											>
												<Copy />
												Copy Row JSON
											</ContextMenuItem>
											<ContextMenuSeparator />
											<ContextMenuItem
												disabled={
													!mutationContext ||
													masked ||
													!resultRowKey(
														mutationContext,
														menuRow.row,
														menuRow.index
													)
												}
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
							visibleRowCount !== result.rowCount
								? `${visibleRowCount} / `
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
					{mutationDisabledReason && result.rowCount > 0 && (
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
