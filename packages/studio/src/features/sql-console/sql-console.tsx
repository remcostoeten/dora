import { receiveInSqlConsole } from './console-handoff'
import { Suspense, useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useStableCallback } from '@studio/shared/hooks/use-stable-callback'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { getEditorModels, getSelectedEditorText } from '@studio/core/editor-host'
import { useAdapter, useIsTauri } from '@studio/core/data-provider/context'
import { useSettings } from '@studio/core/settings'
import { useConnections } from '@studio/core/data-provider'
import { useSchema } from '@studio/core/data-provider/hooks'
import { askAi, buildExplainQueryPrompt } from '@studio/features/ai-assistant/ai-actions'
import { getAdapterError } from '@studio/core/data-provider/types'
import type { AdapterResult, QueryResult } from '@studio/core/data-provider/types'
import { collectQueryRows } from '@studio/core/data-provider/query-row-source'
import { useShortcut, useEffectiveShortcuts } from '@studio/core/shortcuts'
import { useWhileViewActive } from '@studio/core/workspace-views'
import {
	SQL_CONSOLE_PALETTE_EVENT,
	type SqlConsolePaletteCommand
} from '@studio/features/command-palette/events'
import { setAiEditorContext } from '@studio/features/ai-assistant/editor-context'
import { ResizablePanels } from '@studio/features/drizzle-runner/components/resizable-panels'
import { PrismaRunner } from '@studio/features/prisma-runner'

import { DEFAULT_QUERY } from '../../features/drizzle-runner/data'
import { isBlankEditorContent, resolveSeedQueries } from './lib/seed-query'
import { hasQueuedWrites } from './lib/result-write-queue'
import { buildDefaultSqlQuery } from '@studio/shared/utils/default-query-table'
import { drizzleQueryToSql } from '../../features/drizzle-runner/utils/drizzle-query'
import { AiCmdK } from './components/ai-cmd-k'
import { ConsoleHeader, EditorActionBar } from './components/console-toolbar'
import { QueryTabBar } from './components/query-tab-bar'
import { QueryHistoryPanel } from './components/query-history-panel'
import { SqlResults } from './components/sql-results'
import { UnifiedSidebar } from './components/unified-sidebar'
import { DEFAULT_SQL } from './data'
import { extractMutationSourceTable } from './query-target'
import {
	DEFAULT_SQL_CONSOLE_SIDEBAR_WIDTH,
	SQL_CONSOLE_NARROW_WIDTH,
	getSqlConsoleSidebarStateForWidth,
	getSqlConsoleSidebarWidthOnOpen
} from './sidebar-state'
import { buildExplainSql } from './lib/explain-sql'
import { useQueryHistory } from './stores/query-history-store'
import { QueryTabProvider, dropSnippets, useQueryTabs } from './stores/tab-store'
import { clearTableSnapshots, useActiveTab } from '@studio/core/workspace-store'
import { isConnectionUnavailableError } from '@studio/shared/utils/error-messages'
import { Skeleton } from '@studio/shared/ui/skeleton'
import { toast } from '@studio/shared/ui/notifier'
import type { ResultViewMode, SqlQueryResult, SqlSnippet, TableInfo } from './types'
import type { ResultChartConfig } from '@studio/features/result-charts/types'
import { SqlEditor } from './components/sql-editor'
import { CodeEditor } from '@studio/features/drizzle-runner/components/code-editor'

function requireOk<T>(result: AdapterResult<T>): T {
	if (!result.ok) throw new Error(getAdapterError(result))
	return result.data
}

function notifyFailure(title: string, error: unknown) {
	toast.error(title, {
		description: error instanceof Error ? error.message : String(error)
	})
}

/**
 * Reports a background failure, staying silent when the cause is an unreachable
 * database — that is surfaced once by the studio's connection state rather than
 * once per request the dead connection sinks.
 */
function notifyBackgroundFailure(title: string, error: unknown) {
	if (isConnectionUnavailableError(error)) return
	notifyFailure(title, error)
}

/**
 * Whether a keyboard event originates from a text-entry context (a form
 * control, a contentEditable region, or the Monaco editor). Bare single-key
 * shortcuts must defer to it so typing a literal "h"/"v" inside the editor is
 * not swallowed and re-routed to a panel toggle. The built-in "typing" preset
 * only inspects `event.target`, which does not resolve to Monaco's hidden
 * input textarea here, so both `event.target` and the focused element are
 * checked.
 */
function isTextEntryTarget(event: KeyboardEvent): boolean {
	const candidates: Array<EventTarget | Element | null> = [
		event.target,
		typeof document !== 'undefined' ? document.activeElement : null
	]
	return candidates.some(function (candidate) {
		if (!(candidate instanceof HTMLElement)) return false
		if (candidate.closest('.monaco-editor')) return true
		const tag = candidate.tagName
		return (
			tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || candidate.isContentEditable
		)
	})
}

type Props = {
	activeConnectionId?: string
	getConnectionName?: (id: string) => string
}

export function SqlConsole(props: Props) {
	return (
		<QueryTabProvider connectionId={props.activeConnectionId || null}>
			<SqlConsoleInner {...props} />
		</QueryTabProvider>
	)
}

function SqlConsoleInner({ activeConnectionId, getConnectionName }: Props) {
	const adapter = useAdapter()
	const isTauri = useIsTauri()
	const { settings: appSettings } = useSettings()
	const hideAi = appSettings.hideAi
	const { data: connections } = useConnections()
	const tabStore = useQueryTabs()
	const { activeTab } = tabStore

	// Derive per-tab state
	const mode = activeTab.mode
	const currentSqlQuery = activeTab.sqlContent
	const currentDrizzleQuery = activeTab.drizzleContent
	const readLiveSql = useCallback(
		() => getEditorModels('sql').get(`sql:${activeTab.id}`)?.getValue() ?? currentSqlQuery,
		[activeTab.id, currentSqlQuery]
	)
	const readLiveDrizzle = useCallback(
		() =>
			getEditorModels('typescript').get(`drizzle:${activeTab.id}`)?.getValue() ??
			currentDrizzleQuery,
		[activeTab.id, currentDrizzleQuery]
	)
	const result = activeTab.result
	const isExecuting = activeTab.isExecuting
	const viewMode = activeTab.viewMode
	const chartConfig = activeTab.chartConfig
	const historyEntryId = activeTab.historyEntryId
	const activeSnippetId = mode === 'prisma' ? null : activeTab.snippetIds[mode]

	function setMode(m: 'sql' | 'drizzle' | 'prisma') {
		tabStore.setTabMode(activeTab.id, m)
	}
	function setCurrentSqlQuery(v: string) {
		tabStore.updateTabContent(activeTab.id, 'sqlContent', v)
	}
	function setCurrentDrizzleQuery(v: string) {
		tabStore.updateTabContent(activeTab.id, 'drizzleContent', v)
	}
	function setViewMode(v: ResultViewMode) {
		tabStore.setTabViewMode(activeTab.id, v)
	}

	function renderEditorFallback() {
		return (
			<div className='h-full bg-editor p-4'>
				<div className='h-full rounded-md border border-border/60 bg-black/20 p-4'>
					<div className='space-y-3'>
						{['w-5/12', 'w-8/12', 'w-6/12', 'w-7/12', 'w-4/12'].map(
							function (width, index) {
								return (
									<Skeleton key={index} className={`h-4 bg-white/10 ${width}`} />
								)
							}
						)}
					</div>
				</div>
			</div>
		)
	}

	const [snippets, setSnippets] = useState<SqlSnippet[]>([])
	const [showRightSidebar, setShowRightSidebar] = useState(true)
	const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SQL_CONSOLE_SIDEBAR_WIDTH)
	const sbwRef = useRef(DEFAULT_SQL_CONSOLE_SIDEBAR_WIDTH)
	const sidebarRef = useRef<HTMLDivElement>(null)
	const consoleRef = useRef<HTMLDivElement>(null)
	const showRightSidebarRef = useRef(showRightSidebar)
	showRightSidebarRef.current = showRightSidebar

	useLayoutEffect(() => {
		const element = consoleRef.current
		if (!element) return
		let isNarrow = false
		let reopenWhenWide = false

		function handleWidth() {
			const width = element?.clientWidth ?? 0
			if (width === 0) return
			const nextIsNarrow = width < SQL_CONSOLE_NARROW_WIDTH
			if (nextIsNarrow === isNarrow) return
			isNarrow = nextIsNarrow
			if (isNarrow) {
				reopenWhenWide = showRightSidebarRef.current
				setShowRightSidebar(false)
			} else if (reopenWhenWide) {
				setShowRightSidebar(true)
			}
		}

		handleWidth()
		const observer = new ResizeObserver(handleWidth)
		observer.observe(element)
		return () => observer.disconnect()
	}, [])

	// Cancellation is per tab: each tab tracks its own in-flight backend
	// statement ids and cancelled flag, so cancelling one tab's query never
	// cancels or silences a query running in another tab.
	const cancelledTabsRef = useRef<Set<string>>(new Set())
	const executingTabsRef = useRef<Set<string>>(new Set())
	const inFlightQueryIdsRef = useRef<Map<string, number[]>>(new Map())
	const [slowTabs, setSlowTabs] = useState<Set<string>>(() => new Set())
	const nextResultIdRef = useRef(0)
	const deletedSnippetIdsRef = useRef<Set<string>>(new Set())
	const isSavingSnippetRef = useRef(false)
	const [autoExpandFolder, setAutoExpandFolder] = useState<string | null>(null)
	const [showFilter, setShowFilter] = useState(false)
	const [showHistory, setShowHistory] = useState(false)
	const [showAiCmdK, setShowAiCmdK] = useState(false)

	// The shared schema query (single-flight with the sidebar and the grid);
	// 'dora-schema-refresh' invalidations flow through it, so the console no
	// longer runs its own connect + introspection.
	const schemaQuery = useSchema(activeConnectionId || undefined)
	const tables = useMemo(
		function mapSchemaTables(): TableInfo[] {
			const schemaTables = schemaQuery.data?.tables
			if (!schemaTables) return []
			return schemaTables.map(function (t) {
				return {
					name: t.name,
					schema: t.schema,
					type: 'table' as const,
					rowCount: t.row_count_estimate ?? 0,
					columns: t.columns.map(function (c) {
						return {
							name: c.name,
							type: c.data_type,
							nullable: c.is_nullable,
							primaryKey: c.is_primary_key
						}
					})
				}
			})
		},
		[schemaQuery.data]
	)
	const drizzleTables = useMemo(
		() =>
			tables.map((t) => ({
				name: t.name,
				columns: (t.columns || []).map((c) => ({
					name: c.name,
					type: c.type,
					nullable: c.nullable ?? false,
					primaryKey: c.primaryKey ?? false
				}))
			})),
		[tables]
	)

	const { history, addToHistory, updateChartConfig } = useQueryHistory()
	const workspaceTab = useActiveTab()

	const handleChartConfigChange = useStableCallback(function (
		nextChartConfig: ResultChartConfig
	) {
		tabStore.setTabChartConfig(activeTab.id, nextChartConfig)
		if (historyEntryId) {
			updateChartConfig(historyEntryId, nextChartConfig)
		}
	})

	// Published to a store the assistant panel subscribes to, not up through the
	// shell: this runs on every keystroke, and a shell prop would commit the
	// whole shell with it.
	useEffect(
		function syncAiEditorContext() {
			if (mode === 'prisma') {
				setAiEditorContext(null)
				return
			}
			setAiEditorContext({
				mode,
				content: mode === 'sql' ? currentSqlQuery : currentDrizzleQuery
			})

			return function clearAiEditorContext() {
				setAiEditorContext(null)
			}
		},
		[mode, currentSqlQuery, currentDrizzleQuery]
	)

	const loadSnippets = useCallback(async () => {
		const [scriptsRes, foldersRes] = await Promise.all([
			adapter.getScripts(activeConnectionId || null),
			adapter.getSnippetFolders()
		])

		const newSnippets: SqlSnippet[] = []

		if (foldersRes.ok) {
			foldersRes.data.forEach((f) => {
				newSnippets.push({
					id: `folder-${f.id}`,
					name: f.name,
					content: '',
					createdAt: new Date(f.created_at),
					updatedAt: new Date(f.updated_at),
					isFolder: true,
					parentId: f.parent_id ? `folder-${f.parent_id}` : null
				})
			})
		}

		if (scriptsRes.ok) {
			scriptsRes.data.forEach((s) => {
				newSnippets.push({
					id: s.id.toString(),
					name: s.name,
					content: s.query_text,
					createdAt: new Date(s.created_at),
					updatedAt: new Date(s.updated_at),
					isFolder: false,
					parentId: s.folder_id ? `folder-${s.folder_id}` : null
				})
			})
		}

		setSnippets(newSnippets)
	}, [adapter, activeConnectionId])

	useEffect(
		function () {
			if (activeConnectionId) {
				loadSnippets().catch(function (error) {
					console.error('Failed to load snippets:', error)
					notifyFailure('Failed to load snippets', error)
				})
			}
		},
		[activeConnectionId, loadSnippets]
	)

	// One-shot per connection: once the schema first arrives, fill editors the
	// user has not written in. Tabs restored from storage keep their content,
	// and the ref guard keeps later schema invalidations from re-seeding.
	const defaultQueryConnectionRef = useRef<string | null>(null)
	useEffect(
		function seedBlankEditorsForConnection() {
			if (!activeConnectionId) {
				defaultQueryConnectionRef.current = null
				return
			}
			if (defaultQueryConnectionRef.current === activeConnectionId) return
			if (!schemaQuery.data) return
			if (activeTab.connectionId !== activeConnectionId) return
			defaultQueryConnectionRef.current = activeConnectionId

			const seed = resolveSeedQueries({
				history,
				connectionId: activeConnectionId,
				tables,
				selectedTableName:
					workspaceTab?.connectionId === activeConnectionId
						? workspaceTab.tableName
						: null,
				connectionType: connections?.find(function (c) {
					return c.id === activeConnectionId
				})?.type
			})
			if (seed.sql && isBlankEditorContent(activeTab.sqlContent, DEFAULT_SQL)) {
				setCurrentSqlQuery(seed.sql)
			}
			if (seed.drizzle && isBlankEditorContent(activeTab.drizzleContent, DEFAULT_QUERY)) {
				setCurrentDrizzleQuery(seed.drizzle)
			}
		},
		[activeConnectionId, schemaQuery.data, tables, activeTab.id, activeTab.connectionId]
	)

	useEffect(
		function reportSchemaFailure() {
			if (schemaQuery.error) {
				console.error('Failed to fetch schema:', schemaQuery.error)
				notifyBackgroundFailure('Failed to fetch schema', schemaQuery.error)
			}
		},
		[schemaQuery.error]
	)

	useEffect(
		function listenForOpenTableInSql() {
			return receiveInSqlConsole('dora-open-table-in-sql', ({ tableName }) => {
				tabStore.setTabMode(activeTab.id, 'sql')
				const connectionType = connections?.find(function (c) {
					return c.id === activeConnectionId
				})?.type
				tabStore.updateTabContent(
					activeTab.id,
					'sqlContent',
					buildDefaultSqlQuery(tableName, connectionType)
				)
				tabStore.setTabSnippet(activeTab.id, 'sql', null)
			})
		},
		[activeTab.id, tabStore, connections, activeConnectionId]
	)

	// Seed the active tab with arbitrary SQL handed off from another feature
	// (e.g. the ORM cockpit's generated migration). Mirrors the table-open event.
	useEffect(
		function listenForOpenSqlContent() {
			return receiveInSqlConsole('dora-open-sql-content', ({ sql }) => {
				tabStore.setTabMode(activeTab.id, 'sql')
				tabStore.updateTabContent(activeTab.id, 'sqlContent', sql)
				tabStore.setTabSnippet(activeTab.id, 'sql', null)
			})
		},
		[activeTab.id, tabStore]
	)

	const activeConnection = connections?.find((connection) => connection.id === activeConnectionId)
	const databaseType = activeConnection?.type

	const handleExecute = useCallback(
		async (codeOverride?: string, modeOverride?: 'sql' | 'drizzle') => {
			if (isExecuting || executingTabsRef.current.has(activeTab.id)) return
			// Prisma mode is handled by the self-contained PrismaRunner.
			if (!modeOverride && mode === 'prisma') return

			const executingTabId = activeTab.id
			const executingConnectionId = activeConnectionId
			const executingDatabaseType = databaseType
			const nextResultId = () => `sql-result:${executingTabId}:${++nextResultIdRef.current}`
			cancelledTabsRef.current.delete(executingTabId)
			executingTabsRef.current.add(executingTabId)
			setSlowTabs((previous) => {
				if (!previous.has(executingTabId)) return previous
				const next = new Set(previous)
				next.delete(executingTabId)
				return next
			})

			const trackQueryIds = {
				waitUntilSettled: true,
				onStarted: (queryIds: number[]) => {
					inFlightQueryIdsRef.current.set(executingTabId, queryIds)
					// If the user clicked Cancel (or closed the tab) before the
					// backend returned statement ids, cancel only these exact
					// ids now rather than cancelling every running query globally.
					if (cancelledTabsRef.current.has(executingTabId)) {
						void adapter.cancelQueries(queryIds)
					}
				},
				onRows: (preview: QueryResult) => {
					if (cancelledTabsRef.current.has(executingTabId)) return
					tabStore.setTabResult(executingTabId, {
						...preview,
						resultId: nextResultId(),
						connectionId: executingConnectionId,
						databaseType: executingDatabaseType,
						executionTime: preview.executionTime ?? 0,
						queryType: 'SELECT'
					})
				},
				onSlow: () => {
					if (cancelledTabsRef.current.has(executingTabId)) return
					setSlowTabs((previous) => {
						if (previous.has(executingTabId)) return previous
						const next = new Set(previous)
						next.add(executingTabId)
						return next
					})
				}
			}

			tabStore.setTabExecuting(executingTabId, true)
			const nextMode = modeOverride || mode
			const historyQuery =
				codeOverride || (nextMode === 'sql' ? readLiveSql() : readLiveDrizzle())

			try {
				if (nextMode === 'sql') {
					const queryToRun = codeOverride || readLiveSql()
					if (!executingConnectionId) {
						throw new Error('No connection selected')
					}
					const res = await adapter.executeQuery(
						executingConnectionId,
						queryToRun,
						trackQueryIds
					)
					if (cancelledTabsRef.current.has(executingTabId)) {
						throw new Error('Query cancelled')
					}
					if (res.ok) {
						const columns = Array.isArray(res.data.columns) ? res.data.columns : []
						const columnDefinitions = res.data.columnDefinitions

						const rows = Array.isArray(res.data.rows)
							? res.data.rows.map((row: any) => {
									if (
										typeof row === 'object' &&
										row !== null &&
										!Array.isArray(row)
									) {
										return row
									}
									if (Array.isArray(row)) {
										const obj: Record<string, any> = {}
										columns.forEach((col: string, i: number) => {
											obj[col] = row[i]
										})
										return obj
									}
									return {}
								})
							: []

						const queryType = getQueryType(queryToRun)

						tabStore.setTabResult(executingTabId, {
							resultId: nextResultId(),
							connectionId: executingConnectionId,
							databaseType: executingDatabaseType,
							columns,
							rows,
							rowSource: res.data.rowSource,
							rowCount: res.data.rowCount,
							executionTime: res.data.executionTime || 0,
							queryType,
							columnDefinitions,
							sourceTable: extractMutationSourceTable(
								queryToRun,
								executingDatabaseType
							),
							executedQuery: queryToRun
						})
						// Auto-title the tab from the query
						tabStore.autoTitleTab(executingTabId, queryToRun)

						// Clear table viewer cache so it refetches when user switches to it.
						if (queryType !== 'SELECT') {
							clearTableSnapshots()
						}

						// Schema + row-count metadata must refresh after DDL and row-changing SQL.
						const shouldRefreshSchema =
							/\b(create|alter|drop|truncate|rename|attach|detach|insert|delete|merge|replace)\b/i.test(
								queryToRun
							)
						if (shouldRefreshSchema) {
							window.dispatchEvent(
								new CustomEvent('dora-schema-refresh', {
									detail: { connectionId: executingConnectionId }
								})
							)
						}

						const historyId = addToHistory({
							query: queryToRun,
							mode: 'sql',
							connectionId: executingConnectionId,
							executionTimeMs: res.data.executionTime || 0,
							success: true,
							rowCount: res.data.rowCount,
							chartConfig
						})
						tabStore.setTabHistoryEntry(executingTabId, historyId)
					} else {
						throw new Error(getAdapterError(res))
					}
				} else {
					const queryToRun = codeOverride || readLiveDrizzle()
					if (!executingConnectionId) {
						throw new Error('No connection selected')
					}

					const sqlToRun = drizzleQueryToSql(queryToRun)
					const res = await adapter.executeQuery(
						executingConnectionId,
						sqlToRun,
						trackQueryIds
					)
					if (cancelledTabsRef.current.has(executingTabId)) {
						throw new Error('Query cancelled')
					}

					if (res.ok) {
						tabStore.setTabResult(executingTabId, {
							resultId: nextResultId(),
							connectionId: executingConnectionId,
							databaseType: executingDatabaseType,
							columns: res.data.columns,
							rows: res.data.rows,
							rowSource: res.data.rowSource,
							rowCount: res.data.rowCount,
							executionTime: res.data.executionTime || 0,
							error: res.data.error,
							queryType: getQueryType(sqlToRun),
							columnDefinitions: res.data.columnDefinitions,
							sourceTable: extractMutationSourceTable(
								sqlToRun,
								executingDatabaseType
							),
							executedQuery: sqlToRun
						})

						const historyId = addToHistory({
							query: queryToRun,
							mode: 'drizzle',
							connectionId: executingConnectionId,
							executionTimeMs: res.data.executionTime || 0,
							success: !res.data.error,
							error: res.data.error,
							rowCount: res.data.rowCount,
							chartConfig
						})
						tabStore.setTabHistoryEntry(executingTabId, historyId)

						// Drizzle queries may also mutate data (insert, update, delete).
						const lowerQuery = queryToRun.toLowerCase()
						const mutatesData =
							lowerQuery.includes('.insert') ||
							lowerQuery.includes('.update') ||
							lowerQuery.includes('.delete')
						if (mutatesData) {
							clearTableSnapshots()
						}

						const changesRowCount =
							lowerQuery.includes('.insert') || lowerQuery.includes('.delete')
						if (changesRowCount) {
							window.dispatchEvent(
								new CustomEvent('dora-schema-refresh', {
									detail: { connectionId: executingConnectionId }
								})
							)
						}
					} else {
						throw new Error(getAdapterError(res))
					}
				}
			} catch (error) {
				const wasCancelled =
					cancelledTabsRef.current.has(executingTabId) ||
					(error instanceof Error && error.message === 'Query cancelled')
				if (wasCancelled) {
					tabStore.setTabResult(executingTabId, {
						resultId: nextResultId(),
						connectionId: executingConnectionId,
						databaseType: executingDatabaseType,
						columns: [],
						rows: [],
						rowCount: 0,
						executionTime: 0,
						cancelled: true,
						queryType: 'OTHER'
					})
				} else {
					const errorMsg = error instanceof Error ? error.message : 'An error occurred'
					tabStore.setTabResult(executingTabId, {
						resultId: nextResultId(),
						connectionId: executingConnectionId,
						databaseType: executingDatabaseType,
						columns: [],
						rows: [],
						rowCount: 0,
						executionTime: 0,
						error: errorMsg,
						queryType: 'OTHER'
					})

					const historyId = addToHistory({
						query: historyQuery,
						mode: nextMode === 'sql' ? 'sql' : 'drizzle',
						connectionId: executingConnectionId || null,
						executionTimeMs: 0,
						success: false,
						error: errorMsg
					})
					tabStore.setTabHistoryEntry(executingTabId, historyId)
				}
			} finally {
				cancelledTabsRef.current.delete(executingTabId)
				executingTabsRef.current.delete(executingTabId)
				inFlightQueryIdsRef.current.delete(executingTabId)
				setSlowTabs((previous) => {
					if (!previous.has(executingTabId)) return previous
					const next = new Set(previous)
					next.delete(executingTabId)
					return next
				})
				tabStore.setTabExecuting(executingTabId, false)
			}
		},
		[
			mode,
			readLiveSql,
			readLiveDrizzle,
			isExecuting,
			activeConnectionId,
			databaseType,
			adapter,
			addToHistory,
			activeTab.id,
			chartConfig,
			tabStore
		]
	)

	const handleCancel = useCallback(async () => {
		const tabId = activeTab.id
		cancelledTabsRef.current.add(tabId)
		const queryIds = inFlightQueryIdsRef.current.get(tabId)
		if (queryIds && queryIds.length > 0) {
			await adapter.cancelQueries(queryIds)
		}
		// If statement ids have not arrived yet, `onStarted` will cancel only
		// this tab's ids as soon as they arrive. Never fall back to the
		// global `cancelActiveQuery`, which cancels every connection's queries.
	}, [adapter, activeTab.id])

	const handleCloseQueryTab = useCallback(
		async (tabId: string) => {
			const queryIds = inFlightQueryIdsRef.current.get(tabId)
			if (executingTabsRef.current.has(tabId) || (queryIds && queryIds.length > 0)) {
				cancelledTabsRef.current.add(tabId)
			}
			if (queryIds && queryIds.length > 0) {
				await adapter.cancelQueries(queryIds)
				inFlightQueryIdsRef.current.delete(tabId)
			}
			const index = tabStore.tabs.findIndex((tab) => tab.id === tabId)
			const tab = tabStore.tabs[index]
			if (!tab || tabStore.tabs.length <= 1) return
			const closedTab = {
				...tab,
				// Undo must not bring back edits that were shown but never saved.
				result: tab.result && hasQueuedWrites(tab.result) ? null : tab.result,
				sqlContent:
					getEditorModels('sql').get(`sql:${tabId}`)?.getValue() ?? tab.sqlContent,
				drizzleContent:
					getEditorModels('typescript').get(`drizzle:${tabId}`)?.getValue() ??
					tab.drizzleContent
			}
			const isUntouched =
				!tab.isDirty &&
				tab.lastExecutedAt === null &&
				closedTab.sqlContent === tab.sqlContent &&
				closedTab.drizzleContent === tab.drizzleContent
			tabStore.closeTab(tabId)
			if (isUntouched) return
			toast.info(`Closed ${closedTab.title}`, {
				duration: 8000,
				action: {
					label: 'Undo',
					onClick: () =>
						tabStore.restoreTab(
							dropSnippets(closedTab, (id) => deletedSnippetIdsRef.current.has(id)),
							index
						)
				}
			})
		},
		[adapter, tabStore]
	)

	useEffect(
		function cancelQueriesWhenConsoleUnmounts() {
			return function cleanup() {
				for (const tabId of executingTabsRef.current) {
					cancelledTabsRef.current.add(tabId)
				}
				const queryIds = Array.from(inFlightQueryIdsRef.current.values()).flat()
				if (queryIds.length > 0) {
					void adapter.cancelQueries(queryIds)
					inFlightQueryIdsRef.current.clear()
				}
			}
		},
		[adapter]
	)

	const handleExplainQuery = useCallback(() => {
		const query = (mode === 'sql' ? readLiveSql() : readLiveDrizzle()).trim()
		if (!query) return
		askAi(buildExplainQueryPrompt(query))
	}, [mode, readLiveSql, readLiveDrizzle])

	const handleExplainAnalyze = useCallback(() => {
		const explained = buildExplainSql(readLiveSql(), databaseType)
		if (!explained.ok) {
			toast.error(explained.message)
			return
		}

		if (mode !== 'sql') {
			setMode('sql')
		}
		handleExecute(explained.sql, 'sql').catch(function (error) {
			console.error('Failed to show the query plan:', error)
			notifyFailure('Failed to show the query plan', error)
		})
	}, [databaseType, readLiveSql, mode, handleExecute])

	useEffect(
		function registerCaptureHelpers() {
			if (typeof window === 'undefined') return
			if (!window.__DORA_CAPTURE_MODE) return

			window.__DORA_CAPTURE_SET_SQL = function (sql: string) {
				tabStore.setTabMode(activeTab.id, 'sql')
				tabStore.updateTabContent(activeTab.id, 'sqlContent', sql)
			}

			window.__DORA_CAPTURE_RUN_SQL = function (sql: string) {
				void handleExecute(sql, 'sql')
			}

			window.__DORA_CAPTURE_SET_DRIZZLE = function (code: string) {
				tabStore.setTabMode(activeTab.id, 'drizzle')
				tabStore.updateTabContent(activeTab.id, 'drizzleContent', code)
			}

			window.__DORA_CAPTURE_RUN_DRIZZLE = function (code: string) {
				void handleExecute(code, 'drizzle')
			}

			return function () {
				delete window.__DORA_CAPTURE_SET_SQL
				delete window.__DORA_CAPTURE_RUN_SQL
				delete window.__DORA_CAPTURE_SET_DRIZZLE
				delete window.__DORA_CAPTURE_RUN_DRIZZLE
			}
		},
		[activeTab.id, handleExecute, tabStore]
	)

	useEffect(
		function listenForPaletteCommands() {
			function onPaletteCommand(event: Event) {
				const customEvent = event as CustomEvent<SqlConsolePaletteCommand>
				const detail = customEvent.detail

				if (!detail) return

				if (detail.type === 'set-mode') {
					setMode(detail.mode)
					return
				}

				if (detail.type === 'toggle-history') {
					setShowHistory(function (current) {
						return detail.open ?? !current
					})
					return
				}

				if (detail.type === 'load-query') {
					const targetMode = detail.mode || inferPaletteMode(detail.query)

					setMode(targetMode)
					if (targetMode === 'sql') {
						setCurrentSqlQuery(detail.query)
					} else {
						setCurrentDrizzleQuery(detail.query)
					}
					tabStore.setTabSnippet(
						activeTab.id,
						targetMode === 'sql' ? 'sql' : 'drizzle',
						null
					)

					if (detail.execute) {
						requestAnimationFrame(function () {
							handleExecute(detail.query, targetMode).catch(function (error) {
								console.error('Failed to execute palette SQL command:', error)
								notifyFailure('Failed to execute SQL command', error)
							})
						})
					}
				}
			}

			window.addEventListener(SQL_CONSOLE_PALETTE_EVENT, onPaletteCommand as EventListener)
			return function () {
				window.removeEventListener(
					SQL_CONSOLE_PALETTE_EVENT,
					onPaletteCommand as EventListener
				)
			}
		},
		[handleExecute]
	)

	function getQueryType(query: string): 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'OTHER' {
		const trimmed = query.trim().toUpperCase()
		if (trimmed.startsWith('SELECT')) return 'SELECT'
		if (trimmed.startsWith('INSERT')) return 'INSERT'
		if (trimmed.startsWith('UPDATE')) return 'UPDATE'
		if (trimmed.startsWith('DELETE')) return 'DELETE'
		return 'OTHER'
	}
	function handlePrettify() {
		if (mode === 'sql') {
			const lines = readLiveSql().split('\n')
			const prettified = lines
				.map((line) => line.trim())
				.filter((line) => line.length > 0)
				.join('\n')
			setCurrentSqlQuery(prettified)
		} else {
			const lines = readLiveDrizzle().split('\n')
			const prettified = lines
				.map((line) => line.trim())
				.filter((line) => line.length > 0)
				.join('\n')
			setCurrentDrizzleQuery(prettified)
		}
	}

	const handlePatchResult = useCallback(
		(
			tabId: string,
			targetResult: SqlQueryResult,
			updater: (current: SqlQueryResult) => SqlQueryResult
		) => {
			tabStore.patchTabResult(tabId, (current) => {
				if (!current) return current
				const isSameResult = targetResult.resultId
					? current.resultId === targetResult.resultId
					: current === targetResult
				if (!isSameResult) return current
				return updater(current)
			})
		},
		[tabStore]
	)
	const isResultCurrent = useStableCallback((tabId: string, targetResult: SqlQueryResult) => {
		const current = tabStore.tabs.find((tab) => tab.id === tabId)?.result
		if (!current || executingTabsRef.current.has(tabId)) return false
		return targetResult.resultId
			? current.resultId === targetResult.resultId
			: current === targetResult
	})
	const handleViewModeChange = useStableCallback(setViewMode)

	const handleExport = useCallback(async () => {
		if (!result || result.rowCount === 0) return

		const rows = await collectQueryRows(result)
		const jsonString = JSON.stringify(rows, null, 2)
		const blob = new Blob([jsonString], { type: 'application/json' })
		const url = URL.createObjectURL(blob)
		const a = document.createElement('a')
		a.href = url
		a.download = 'query-results.json'
		a.click()
		URL.revokeObjectURL(url)
	}, [result])

	const handleExportCsv = useCallback(async () => {
		if (!result || result.rowCount === 0) return

		const headers = result.columns.join(',')
		const allRows = await collectQueryRows(result)
		const rows = allRows
			.map(function (row) {
				return result.columns
					.map(function (col) {
						const value = row[col]
						if (value === null || value === undefined) return ''
						const stringValue = String(value)
						if (
							stringValue.includes(',') ||
							stringValue.includes('"') ||
							stringValue.includes('\n')
						) {
							return '"' + stringValue.replace(/"/g, '""') + '"'
						}
						return stringValue
					})
					.join(',')
			})
			.join('\n')

		const csvContent = headers + '\n' + rows
		const blob = new Blob([csvContent], { type: 'text/csv' })
		const url = URL.createObjectURL(blob)
		const a = document.createElement('a')
		a.href = url
		a.download = 'query-results.csv'
		a.click()
		URL.revokeObjectURL(url)
	}, [result])

	const toggleRightSidebar = useCallback(
		function () {
			if (showRightSidebar) {
				setShowRightSidebar(false)
				return
			}

			sbwRef.current = getSqlConsoleSidebarWidthOnOpen(sidebarWidth)
			setSidebarWidth(sbwRef.current)
			setShowRightSidebar(true)
		},
		[showRightSidebar, sidebarWidth]
	)

	// Unified snippet handling - works for both SQL and Drizzle
	const handleSnippetSelect = useCallback(
		(id: string) => {
			const snippet = snippets.find((s) => s.id === id)
			if (snippet) {
				tabStore.setTabSnippet(activeTab.id, mode === 'sql' ? 'sql' : 'drizzle', id)
				// Load content into the current mode's editor
				if (mode === 'sql') {
					setCurrentSqlQuery(snippet.content)
				} else {
					setCurrentDrizzleQuery(snippet.content)
				}
			}
		},
		[snippets, mode, activeTab.id, tabStore]
	)

	const handleNewSnippet = useCallback(
		async (parentId?: string | null) => {
			if (!activeConnectionId) return

			let parentFolderId: number | null = null
			if (parentId && parentId.startsWith('folder-')) {
				parentFolderId = parseInt(parentId.replace('folder-', ''), 10)
			}

			const tabId = activeTab.id
			const currentContent = mode === 'sql' ? readLiveSql() : readLiveDrizzle()
			const name = `Snippet ${snippets.length + 1}`

			try {
				const newId = requireOk(
					await adapter.saveScript(
						name,
						currentContent ||
							(mode === 'sql' ? '-- New SQL query' : '// New Drizzle query'),
						activeConnectionId,
						null,
						parentFolderId
					)
				).toString()
				tabStore.setTabSnippet(tabId, mode === 'sql' ? 'sql' : 'drizzle', newId)
				await loadSnippets()
				if (parentId) setAutoExpandFolder(parentId)
			} catch (error) {
				console.error('Failed to save snippet:', error)
				notifyFailure('Failed to save snippet', error)
			}
		},
		[
			activeConnectionId,
			snippets.length,
			mode,
			readLiveSql,
			readLiveDrizzle,
			adapter,
			loadSnippets,
			activeTab.id,
			tabStore
		]
	)

	const saveSnippet = useCallback(async () => {
		if (!activeConnectionId) return
		const currentContent = mode === 'sql' ? readLiveSql() : readLiveDrizzle()

		const active = activeSnippetId
			? snippets.find((s) => s.id === activeSnippetId && !s.isFolder)
			: null

		if (active) {
			let folderId: number | null = null
			if (active.parentId?.startsWith('folder-')) {
				folderId = parseInt(active.parentId.replace('folder-', ''), 10)
			}
			try {
				requireOk(
					await adapter.updateScript(
						parseInt(active.id, 10),
						active.name,
						currentContent,
						activeConnectionId,
						null,
						folderId
					)
				)
				await loadSnippets()
			} catch (error) {
				console.error('Failed to update snippet:', error)
				notifyFailure('Failed to update snippet', error)
			}
		} else {
			await handleNewSnippet(null)
		}
	}, [
		activeConnectionId,
		activeSnippetId,
		snippets,
		mode,
		readLiveSql,
		readLiveDrizzle,
		adapter,
		loadSnippets,
		handleNewSnippet
	])

	const handleSaveSnippet = useCallback(async () => {
		if (isSavingSnippetRef.current) return
		isSavingSnippetRef.current = true
		try {
			await saveSnippet()
		} finally {
			isSavingSnippetRef.current = false
		}
	}, [saveSnippet])

	const handleNewFolder = useCallback(
		async (parentId?: string | null) => {
			// Extract integer ID if parent is a folder
			let parentFolderId: number | null = null
			if (parentId && parentId.startsWith('folder-')) {
				parentFolderId = parseInt(parentId.replace('folder-', ''), 10)
			}

			const name = 'New Folder'
			try {
				requireOk(await adapter.createSnippetFolder(name, parentFolderId))
				await loadSnippets()
			} catch (error) {
				console.error('Failed to create folder:', error)
				notifyFailure('Failed to create folder', error)
			}
		},
		[adapter, loadSnippets]
	)

	const handleRenameSnippet = useCallback(
		async (id: string, newName: string) => {
			if (!activeConnectionId && !id.startsWith('folder-')) return

			if (id.startsWith('folder-')) {
				const folderId = parseInt(id.replace('folder-', ''), 10)
				try {
					requireOk(await adapter.updateSnippetFolder(folderId, newName))
					await loadSnippets()
				} catch (error) {
					console.error('Failed to rename folder:', error)
					notifyFailure('Failed to rename folder', error)
				}
				return
			}

			const snippet = snippets.find((s) => s.id === id)
			if (snippet && !snippet.isFolder) {
				let folderId: number | null = null
				if (snippet.parentId && snippet.parentId.startsWith('folder-')) {
					folderId = parseInt(snippet.parentId.replace('folder-', ''), 10)
				}

				try {
					requireOk(
						await adapter.updateScript(
							parseInt(id, 10),
							newName,
							snippet.content,
							activeConnectionId ?? null,
							null,
							folderId
						)
					)
					await loadSnippets()
				} catch (error) {
					console.error('Failed to rename snippet:', error)
					notifyFailure('Failed to rename snippet', error)
				}
			}
		},
		[activeConnectionId, snippets, adapter, loadSnippets]
	)

	const handleDeleteSnippet = useCallback(
		async (id: string) => {
			if (!activeConnectionId && !id.startsWith('folder-')) return

			if (id.startsWith('folder-')) {
				const folderId = parseInt(id.replace('folder-', ''), 10)
				try {
					requireOk(await adapter.deleteSnippetFolder(folderId))
					await loadSnippets()
				} catch (error) {
					console.error('Failed to delete folder:', error)
					notifyFailure('Failed to delete folder', error)
				}
				return
			}

			try {
				requireOk(await adapter.deleteScript(parseInt(id, 10)))
				deletedSnippetIdsRef.current.add(id)
				tabStore.forgetSnippet(id)
				await loadSnippets()
			} catch (error) {
				console.error('Failed to delete snippet:', error)
				notifyFailure('Failed to delete snippet', error)
			}
		},
		[activeConnectionId, adapter, loadSnippets, tabStore]
	)

	const $ = useShortcut()
	const sqlShortcuts = useEffectiveShortcuts()
	useWhileViewActive(() => {
		$.enableScope('sql-console')
		return () => $.disableScope('sql-console')
	})

	$.bind(sqlShortcuts.runQuery.combo)
		.in('sql-console')
		.on(
			function () {
				handleExecute()
			},
			{ description: sqlShortcuts.runQuery.description }
		)

	$.bind(sqlShortcuts.runSelection.combo)
		.in('sql-console')
		.on(
			function () {
				if (mode === 'prisma') return
				const family = mode === 'sql' ? 'sql' : 'typescript'
				const selected = getSelectedEditorText(family, `${mode}:${activeTab.id}`)
				handleExecute(selected.trim() ? selected : undefined, mode)
			},
			{ description: sqlShortcuts.runSelection.description }
		)

	$.bind(sqlShortcuts.openQueryHistory.combo)
		.in('sql-console')
		.on(
			function () {
				setShowHistory(function (v) {
					return !v
				})
			},
			{ description: sqlShortcuts.openQueryHistory.description }
		)

	$.bind(sqlShortcuts.aiCmdK.combo)
		.in('sql-console')
		.on(
			function () {
				if (hideAi) return
				setShowAiCmdK(function (v) {
					return !v
				})
			},
			{ description: sqlShortcuts.aiCmdK.description }
		)

	$.bind(sqlShortcuts.toggleRightSidebar.combo)
		.in('sql-console')
		.on(
			function () {
				toggleRightSidebar()
			},
			{ description: sqlShortcuts.toggleRightSidebar.description }
		)

	$.bind(sqlShortcuts.switchToSql.combo)
		.in('sql-console')
		.on(
			function () {
				setMode('sql')
			},
			{ description: sqlShortcuts.switchToSql.description }
		)

	$.bind(sqlShortcuts.switchToDrizzle.combo)
		.in('sql-console')
		.on(
			function () {
				setMode('drizzle')
			},
			{ description: sqlShortcuts.switchToDrizzle.description }
		)

	$.bind(sqlShortcuts.switchToPrisma.combo)
		.in('sql-console')
		.on(
			function () {
				setMode('prisma')
			},
			{ description: sqlShortcuts.switchToPrisma.description }
		)

	$.key('h')
		.in('sql-console')
		.except(isTextEntryTarget)
		.on(
			function () {
				setShowHistory(!showHistory)
			},
			{ description: 'Toggle query history' }
		)

	$.key('v')
		.in('sql-console')
		.except(isTextEntryTarget)
		.on(
			function () {
				const modes: ResultViewMode[] = ['table', 'json', 'chart']
				const currentIndex = modes.indexOf(viewMode)
				setViewMode(modes[(currentIndex + 1) % modes.length])
			},
			{ description: 'Cycle result view' }
		)

	// Tab management shortcuts
	$.bind('ctrl+t')
		.in('sql-console')
		.on(
			function () {
				tabStore.addTab()
			},
			{ description: 'New query tab' }
		)

	$.bind(sqlShortcuts.closeTab.combo)
		.in('sql-console')
		.on(
			function () {
				if (tabStore.tabs.length > 1) {
					void handleCloseQueryTab(activeTab.id)
				}
			},
			{ description: sqlShortcuts.closeTab.description }
		)

	$.bind('ctrl+tab')
		.in('sql-console')
		.on(
			function () {
				tabStore.nextTab()
			},
			{ description: 'Next tab' }
		)

	$.bind('ctrl+shift+tab')
		.in('sql-console')
		.on(
			function () {
				tabStore.prevTab()
			},
			{ description: 'Previous tab' }
		)

	// Alt+1 through Alt+9 to switch tabs
	;[1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(function (n) {
		$.bind('alt+' + n)
			.in('sql-console')
			.on(
				function () {
					tabStore.goToTab(n - 1)
				},
				{ description: 'Switch to tab ' + n }
			)
	})

	return (
		<div ref={consoleRef} className='relative flex h-full w-full bg-background overflow-hidden'>
			<PanelGroup direction='horizontal' className='flex-1'>
				{showHistory && (
					<>
						<Panel
							defaultSize={15}
							minSize={10}
							maxSize={25}
							collapsible
							onCollapse={function () {
								setShowHistory(false)
							}}
						>
							<QueryHistoryPanel
								currentConnectionId={activeConnectionId}
								getConnectionName={getConnectionName}
								onSelectQuery={function (item) {
									const targetMode = item.mode ?? mode
									if (targetMode !== mode) setMode(targetMode)
									if (targetMode === 'sql') {
										setCurrentSqlQuery(item.query)
									} else {
										setCurrentDrizzleQuery(item.query)
									}
									tabStore.setTabSnippet(
										activeTab.id,
										targetMode === 'sql' ? 'sql' : 'drizzle',
										null
									)
									tabStore.setTabChartConfig(
										activeTab.id,
										item.chartConfig ?? null
									)
									tabStore.setTabHistoryEntry(activeTab.id, item.id)
									if (item.chartConfig) {
										setViewMode('chart')
									}
								}}
							/>
						</Panel>
						<PanelResizeHandle className='w-1 bg-transparent hover:bg-primary/20 transition-colors cursor-col-resize' />
					</>
				)}

				{/* Main content */}
				<Panel minSize={40}>
					<div className='flex flex-col h-full overflow-hidden'>
						{/* Toolbar */}
						<ConsoleHeader
							mode={mode}
							onModeChange={setMode}
							connectionName={
								activeConnectionId && getConnectionName
									? getConnectionName(activeConnectionId)
									: undefined
							}
							showHistory={showHistory}
							onToggleHistory={function () {
								setShowHistory(!showHistory)
							}}
						/>

						{/* Tab Bar */}
						<QueryTabBar onCloseTab={handleCloseQueryTab} />

						{/* Editor and Results */}
						<div className='flex-1 overflow-hidden'>
							{mode === 'prisma' ? (
								<PrismaRunner connectionId={activeConnectionId} />
							) : (
								<ResizablePanels
									defaultSplit={55}
									minSize={100}
									topPanel={
										<div className='flex flex-col h-full'>
											<div className='relative flex-1 min-h-0'>
												<Suspense fallback={renderEditorFallback()}>
													{mode === 'sql' ? (
														<SqlEditor
															tabId={`sql:${activeTab.id}`}
															value={currentSqlQuery}
															onChange={setCurrentSqlQuery}
															onExecute={(code) =>
																handleExecute(code)
															}
															onSave={handleSaveSnippet}
															onModeChange={setMode}
															isExecuting={isExecuting}
															tables={tables}
															databaseType={databaseType}
														/>
													) : (
														<CodeEditor
															tabId={`drizzle:${activeTab.id}`}
															value={currentDrizzleQuery}
															onChange={setCurrentDrizzleQuery}
															onExecute={function (code) {
																handleExecute(code)
															}}
															onSave={handleSaveSnippet}
															onModeChange={setMode}
															isExecuting={isExecuting}
															tables={drizzleTables}
														/>
													)}
												</Suspense>
											</div>
											<EditorActionBar
												onToggleRightSidebar={toggleRightSidebar}
												showRightSidebar={showRightSidebar}
												isExecuting={isExecuting}
												onRun={function () {
													handleExecute()
												}}
												onCancel={handleCancel}
												onPrettify={handlePrettify}
												onExport={handleExport}
												onExportCsv={handleExportCsv}
												hasResults={!!result}
												showFilter={showFilter}
												onToggleFilter={function () {
													setShowFilter(!showFilter)
												}}
												onSave={handleSaveSnippet}
												onAskAi={
													hideAi
														? undefined
														: function () {
																setShowAiCmdK(true)
															}
												}
												onExplainQuery={
													hideAi ? undefined : handleExplainQuery
												}
												onExplainAnalyze={
													mode === 'sql'
														? handleExplainAnalyze
														: undefined
												}
											/>
										</div>
									}
									bottomPanel={
										<SqlResults
											result={result}
											isExecuting={isExecuting}
											isSlowQuery={slowTabs.has(activeTab.id)}
											onCancel={handleCancel}
											viewMode={viewMode}
											onViewModeChange={handleViewModeChange}
											onExport={handleExport}
											chartConfig={chartConfig}
											onChartConfigChange={handleChartConfigChange}
											connectionId={activeConnectionId}
											tabId={activeTab.id}
											databaseType={databaseType}
											showFilter={showFilter}
											onPatchResult={handlePatchResult}
											isResultCurrent={isResultCurrent}
											query={
												!result?.error || result.cancelled
													? undefined
													: mode === 'sql'
														? currentSqlQuery
														: currentDrizzleQuery
											}
											schemaTables={tables}
											currentDatabase={activeConnection?.database}
										/>
									}
								/>
							)}
						</div>
					</div>
				</Panel>
			</PanelGroup>

			<div
				ref={sidebarRef}
				className='flex h-full max-w-1/2 shrink-0 transition-[width] duration-200 data-[resizing=true]:transition-none'
				style={{
					width: showRightSidebar ? sidebarWidth : 0,
					overflow: 'hidden',
					transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)'
				}}
			>
				<div
					className='w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-primary/20 transition-colors'
					onMouseDown={(e) => {
						const startX = e.clientX
						const startW = sbwRef.current
						const sidebar = sidebarRef.current
						let frame = 0
						document.body.style.cursor = 'col-resize'
						document.body.style.userSelect = 'none'
						if (sidebar) sidebar.dataset.resizing = 'true'
						function onMove(ev: MouseEvent) {
							sbwRef.current = Math.max(
								0,
								Math.min(500, startW - (ev.clientX - startX))
							)
							if (frame) return
							frame = requestAnimationFrame(() => {
								frame = 0
								if (sidebar) sidebar.style.width = `${sbwRef.current}px`
							})
						}
						function onUp() {
							cancelAnimationFrame(frame)
							document.body.style.cursor = ''
							document.body.style.userSelect = ''
							if (sidebar) delete sidebar.dataset.resizing
							const sidebarState = getSqlConsoleSidebarStateForWidth(sbwRef.current)
							setShowRightSidebar(sidebarState.isOpen)
							if (sidebarState.isOpen) {
								setSidebarWidth(sidebarState.width)
							}
							if (sidebar) {
								sidebar.style.width = `${sidebarState.isOpen ? sidebarState.width : 0}px`
							}
							window.removeEventListener('mousemove', onMove)
							window.removeEventListener('mouseup', onUp)
						}
						window.addEventListener('mousemove', onMove)
						window.addEventListener('mouseup', onUp)
					}}
				/>
				<div className='flex-1 h-full bg-sidebar border-l border-sidebar-border'>
					<UnifiedSidebar
						snippets={snippets}
						activeSnippetId={activeSnippetId}
						onSnippetSelect={handleSnippetSelect}
						onNewSnippet={handleNewSnippet}
						onNewFolder={handleNewFolder}
						onRenameSnippet={handleRenameSnippet}
						onDeleteSnippet={handleDeleteSnippet}
						autoExpandFolder={autoExpandFolder}
						onAutoExpandDone={() => setAutoExpandFolder(null)}
					/>
				</div>
			</div>

			<AiCmdK
				open={showAiCmdK && !hideAi}
				onClose={() => setShowAiCmdK(false)}
				activeConnectionId={activeConnectionId}
				isTauri={isTauri}
				onApplySql={function (sql, _explanation, _warnings, execute) {
					if (mode === 'sql') {
						setCurrentSqlQuery(sql)
					} else {
						setCurrentDrizzleQuery(sql)
					}
					if (execute && mode !== 'prisma') {
						requestAnimationFrame(function () {
							handleExecute(sql, mode).catch(function (e) {
								console.error('AI insert+run failed:', e)
								notifyFailure('Failed to execute AI SQL', e)
							})
						})
					}
				}}
			/>
		</div>
	)
}

function inferPaletteMode(query: string): 'sql' | 'drizzle' {
	const normalized = query.toLowerCase()

	if (
		normalized.includes('db.select') ||
		normalized.includes('db.insert') ||
		normalized.includes('db.update') ||
		normalized.includes('db.delete') ||
		normalized.includes('.from(')
	) {
		return 'drizzle'
	}

	return 'sql'
}
