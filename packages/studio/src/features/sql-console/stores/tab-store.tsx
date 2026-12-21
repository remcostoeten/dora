import {
	createContext,
	useContext,
	useReducer,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	ReactNode
} from 'react'
import { readStorageItem, writeStorageItem } from '@studio/shared/lib/safe-storage'
import type { ResultChartConfig } from '@studio/features/result-charts/types'
import { QueryTab, SqlQueryResult, ResultViewMode, SnippetMode, TabSnippetIds } from '../types'
import { DEFAULT_SQL } from '../data'

// ─── Constants ────────────────────────────────────────────────────────────────

const STORAGE_KEY_PREFIX = 'dora-query-tabs'
const MAX_TABS = 20
const PERSIST_DEBOUNCE_MS = 400
const NON_PERSISTED_TAB_FIELDS = new Set(['result', 'isExecuting'])

const NO_SNIPPETS: TabSnippetIds = { sql: null, drizzle: null }

function generateTabId(): string {
	return `tab-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
}

function createDefaultTab(connectionId: string | null): QueryTab {
	return {
		id: generateTabId(),
		title: 'Query 1',
		mode: 'sql',
		sqlContent: DEFAULT_SQL,
		drizzleContent: '',
		result: null,
		isExecuting: false,
		isDirty: false,
		viewMode: 'table',
		chartConfig: null,
		historyEntryId: null,
		snippetIds: NO_SNIPPETS,
		connectionId,
		createdAt: Date.now(),
		lastExecutedAt: null
	}
}

function getNextTitle(tabs: QueryTab[]): string {
	const existing = tabs
		.map(function (t) {
			const match = t.title.match(/^Query (\d+)$/)
			return match ? parseInt(match[1], 10) : 0
		})
		.filter(function (n) {
			return n > 0
		})

	const max = existing.length > 0 ? Math.max(...existing) : 0
	return `Query ${max + 1}`
}

/**
 * Auto-generate a tab title from a SQL query.
 * e.g. "SELECT * FROM customers WHERE …" → "SELECT customers"
 */
function inferTitleFromQuery(query: string): string {
	const trimmed = query.trim()
	if (!trimmed || trimmed.startsWith('--')) return ''

	const upperTrimmed = trimmed.toUpperCase()

	// Try to extract table name for SELECT queries
	const fromMatch = trimmed.match(/\bFROM\s+["'`]?(\w+)["'`]?/i)
	if (fromMatch) {
		const table = fromMatch[1]
		if (upperTrimmed.startsWith('SELECT')) return `SELECT ${table}`
		if (upperTrimmed.startsWith('INSERT')) return `INSERT ${table}`
		if (upperTrimmed.startsWith('UPDATE')) return `UPDATE ${table}`
		if (upperTrimmed.startsWith('DELETE')) return `DELETE ${table}`
	}

	// Fallback: first 30 chars
	const firstLine = trimmed
		.split('\n')[0]
		.replace(/^--\s*/, '')
		.trim()
	if (firstLine.length > 30) return firstLine.substring(0, 27) + '...'
	return firstLine || 'Untitled'
}

// ─── Reducer ──────────────────────────────────────────────────────────────────

type TabState = {
	tabs: QueryTab[]
	activeTabId: string
}

type TabAction =
	| { type: 'ADD_TAB'; connectionId: string | null }
	| { type: 'CLOSE_TAB'; tabId: string }
	| { type: 'RESTORE_TAB'; tab: QueryTab; index: number }
	| { type: 'SET_ACTIVE_TAB'; tabId: string }
	| { type: 'RENAME_TAB'; tabId: string; title: string }
	| {
			type: 'UPDATE_TAB_CONTENT'
			tabId: string
			field: 'sqlContent' | 'drizzleContent'
			value: string
	  }
	| { type: 'SET_TAB_MODE'; tabId: string; mode: 'sql' | 'drizzle' | 'prisma' }
	| { type: 'SET_TAB_RESULT'; tabId: string; result: SqlQueryResult | null }
	| {
			type: 'PATCH_TAB_RESULT'
			tabId: string
			updater: (current: SqlQueryResult | null) => SqlQueryResult | null
	  }
	| { type: 'SET_TAB_EXECUTING'; tabId: string; isExecuting: boolean }
	| { type: 'SET_TAB_VIEW_MODE'; tabId: string; viewMode: ResultViewMode }
	| { type: 'SET_TAB_CHART_CONFIG'; tabId: string; chartConfig: ResultChartConfig | null }
	| { type: 'SET_TAB_HISTORY_ENTRY'; tabId: string; historyEntryId: string | null }
	| {
			type: 'SET_TAB_SNIPPET'
			tabId: string
			mode: SnippetMode
			snippetId: string | null
	  }
	| { type: 'FORGET_SNIPPET'; snippetId: string }
	| { type: 'AUTO_TITLE'; tabId: string; query: string }
	| { type: 'REORDER_TABS'; fromIndex: number; toIndex: number }
	| { type: 'DUPLICATE_TAB'; tabId: string }
	| { type: 'LOAD_TABS'; tabs: QueryTab[]; activeTabId: string }

/**
 * @name dropSnippets
 * @description Unlinks the snippets that match from both modes of a tab. A tab
 * without a match comes back unchanged.
 *
 * @example
 * dropSnippets(tab, (id) => deletedIds.has(id))
 */
export function dropSnippets(tab: QueryTab, isDropped: (snippetId: string) => boolean): QueryTab {
	const { sql, drizzle } = tab.snippetIds
	const snippetIds = {
		sql: sql !== null && isDropped(sql) ? null : sql,
		drizzle: drizzle !== null && isDropped(drizzle) ? null : drizzle
	}
	if (snippetIds.sql === sql && snippetIds.drizzle === drizzle) return tab
	return { ...tab, snippetIds }
}

function insertTab(state: TabState, tab: QueryTab, index: number): TabState {
	if (state.tabs.some((existing) => existing.id === tab.id)) return state
	const tabs = [...state.tabs]
	tabs.splice(index, 0, { ...tab, isExecuting: false })
	return { tabs, activeTabId: tab.id }
}

function tabReducer(state: TabState, action: TabAction): TabState {
	switch (action.type) {
		case 'ADD_TAB': {
			if (state.tabs.length >= MAX_TABS) return state
			const newTab = createDefaultTab(action.connectionId)
			newTab.title = getNextTitle(state.tabs)
			return {
				tabs: [...state.tabs, newTab],
				activeTabId: newTab.id
			}
		}

		case 'CLOSE_TAB': {
			if (state.tabs.length <= 1) return state
			const idx = state.tabs.findIndex(function (t) {
				return t.id === action.tabId
			})
			const newTabs = state.tabs.filter(function (t) {
				return t.id !== action.tabId
			})
			let newActiveId = state.activeTabId

			if (state.activeTabId === action.tabId) {
				// Activate the tab to the left, or the first one
				const newIdx = Math.max(0, idx - 1)
				newActiveId = newTabs[newIdx].id
			}

			return { tabs: newTabs, activeTabId: newActiveId }
		}

		case 'RESTORE_TAB':
			return insertTab(state, action.tab, action.index)

		case 'SET_ACTIVE_TAB':
			return { ...state, activeTabId: action.tabId }

		case 'RENAME_TAB':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, title: action.title }
				})
			}

		case 'UPDATE_TAB_CONTENT':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, [action.field]: action.value, isDirty: true }
				})
			}

		case 'SET_TAB_MODE':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, mode: action.mode }
				})
			}

		case 'SET_TAB_RESULT':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return {
						...t,
						result: action.result,
						isDirty: false,
						lastExecutedAt: action.result ? Date.now() : t.lastExecutedAt
					}
				})
			}

		case 'PATCH_TAB_RESULT': {
			let changed = false
			const nextTabs = state.tabs.map(function (t) {
				if (t.id !== action.tabId) return t
				const nextResult = action.updater(t.result)
				if (nextResult === t.result) return t
				changed = true
				return { ...t, result: nextResult }
			})
			return changed ? { ...state, tabs: nextTabs } : state
		}

		case 'SET_TAB_EXECUTING':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, isExecuting: action.isExecuting }
				})
			}

		case 'SET_TAB_VIEW_MODE':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, viewMode: action.viewMode }
				})
			}

		case 'SET_TAB_CHART_CONFIG':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, chartConfig: action.chartConfig }
				})
			}

		case 'SET_TAB_HISTORY_ENTRY':
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					return { ...t, historyEntryId: action.historyEntryId }
				})
			}

		case 'SET_TAB_SNIPPET':
			return {
				...state,
				tabs: state.tabs.map((tab) =>
					tab.id === action.tabId
						? {
								...tab,
								snippetIds: { ...tab.snippetIds, [action.mode]: action.snippetId }
							}
						: tab
				)
			}

		case 'FORGET_SNIPPET':
			return {
				...state,
				tabs: state.tabs.map((tab) => dropSnippets(tab, (id) => id === action.snippetId))
			}

		case 'AUTO_TITLE': {
			return {
				...state,
				tabs: state.tabs.map(function (t) {
					if (t.id !== action.tabId) return t
					// Only auto-title if still has default name
					if (!/^Query \d+$/.test(t.title) && t.title !== 'Untitled') return t
					const inferred = inferTitleFromQuery(action.query)
					if (!inferred) return t
					return { ...t, title: inferred }
				})
			}
		}

		case 'REORDER_TABS': {
			const newTabs = [...state.tabs]
			const [moved] = newTabs.splice(action.fromIndex, 1)
			newTabs.splice(action.toIndex, 0, moved)
			return { ...state, tabs: newTabs }
		}

		case 'DUPLICATE_TAB': {
			if (state.tabs.length >= MAX_TABS) return state
			const source = state.tabs.find(function (t) {
				return t.id === action.tabId
			})
			if (!source) return state

			const dup: QueryTab = {
				...source,
				id: generateTabId(),
				title: source.title + ' (copy)',
				result: null,
				isExecuting: false,
				historyEntryId: null,
				snippetIds: NO_SNIPPETS,
				createdAt: Date.now(),
				lastExecutedAt: null
			}

			const srcIdx = state.tabs.findIndex(function (t) {
				return t.id === action.tabId
			})
			const newTabs = [...state.tabs]
			newTabs.splice(srcIdx + 1, 0, dup)

			return { tabs: newTabs, activeTabId: dup.id }
		}

		case 'LOAD_TABS':
			return { tabs: action.tabs, activeTabId: action.activeTabId }

		default:
			return state
	}
}

// ─── Context ──────────────────────────────────────────────────────────────────

type TabContextValue = {
	tabs: QueryTab[]
	activeTabId: string
	activeTab: QueryTab
	addTab: () => void
	closeTab: (tabId: string) => void
	restoreTab: (tab: QueryTab, index: number) => void
	setActiveTab: (tabId: string) => void
	renameTab: (tabId: string, title: string) => void
	updateTabContent: (tabId: string, field: 'sqlContent' | 'drizzleContent', value: string) => void
	setTabMode: (tabId: string, mode: 'sql' | 'drizzle' | 'prisma') => void
	setTabResult: (tabId: string, result: SqlQueryResult | null) => void
	patchTabResult: (
		tabId: string,
		updater: (current: SqlQueryResult | null) => SqlQueryResult | null
	) => void
	setTabExecuting: (tabId: string, isExecuting: boolean) => void
	setTabViewMode: (tabId: string, viewMode: ResultViewMode) => void
	setTabChartConfig: (tabId: string, chartConfig: ResultChartConfig | null) => void
	setTabHistoryEntry: (tabId: string, historyEntryId: string | null) => void
	setTabSnippet: (tabId: string, mode: SnippetMode, snippetId: string | null) => void
	forgetSnippet: (snippetId: string) => void
	autoTitleTab: (tabId: string, query: string) => void
	reorderTabs: (fromIndex: number, toIndex: number) => void
	duplicateTab: (tabId: string) => void
	nextTab: () => void
	prevTab: () => void
	goToTab: (index: number) => void
}

const TabContext = createContext<TabContextValue | null>(null)

// ─── Persistence ──────────────────────────────────────────────────────────────

function getStorageKey(connectionId: string | null): string {
	return `${STORAGE_KEY_PREFIX}-${connectionId || 'global'}`
}

type StoredTab = Omit<QueryTab, 'snippetIds'> & {
	snippetIds?: TabSnippetIds
	snippet?: { id: string; mode: SnippetMode } | null
}

function loadTabsFromStorage(connectionId: string | null): TabState | null {
	try {
		const raw = readStorageItem(getStorageKey(connectionId))
		if (!raw) return null
		const parsed = JSON.parse(raw)
		if (parsed && Array.isArray(parsed.tabs) && parsed.tabs.length > 0 && parsed.activeTabId) {
			// Strip non-serializable data (results, executing state)
			const sanitized = parsed.tabs.map(function ({
				snippet,
				snippetIds,
				...t
			}: StoredTab): QueryTab {
				return {
					...t,
					result: null,
					isExecuting: false,
					viewMode:
						t.viewMode === 'json' || t.viewMode === 'chart' ? t.viewMode : 'table',
					chartConfig: t.chartConfig ?? null,
					historyEntryId: t.historyEntryId ?? null,
					snippetIds:
						snippetIds ??
						(snippet ? { ...NO_SNIPPETS, [snippet.mode]: snippet.id } : NO_SNIPPETS)
				}
			})
			return { tabs: sanitized, activeTabId: parsed.activeTabId }
		}
	} catch (e) {
		console.warn('[TabStore] Failed to load tabs:', e)
	}
	return null
}

function saveTabsToStorage(connectionId: string | null, state: TabState): void {
	try {
		// Don't persist results or executing state
		const toSave = {
			tabs: state.tabs.map(function (t) {
				return {
					...t,
					result: null,
					isExecuting: false
				}
			}),
			activeTabId: state.activeTabId
		}
		writeStorageItem(getStorageKey(connectionId), JSON.stringify(toSave), {
			label: 'open query tabs'
		})
	} catch (e) {
		console.warn('[TabStore] Could not serialize tabs:', e)
	}
}

function isPersistedTabEqual(a: QueryTab, b: QueryTab): boolean {
	if (a === b) return true
	const aEntries = Object.entries(a)
	const bFields = new Map(Object.entries(b))
	if (aEntries.length !== bFields.size) return false
	return aEntries.every(([field, value]) => {
		return NON_PERSISTED_TAB_FIELDS.has(field) || bFields.get(field) === value
	})
}

function hasPersistedChange(previous: TabState, next: TabState): boolean {
	if (previous === next) return false
	if (previous.activeTabId !== next.activeTabId) return true
	if (previous.tabs.length !== next.tabs.length) return true
	return next.tabs.some((tab, index) => !isPersistedTabEqual(previous.tabs[index], tab))
}

type PersistSnapshot = {
	connectionId: string | null
	state: TabState
}

// ─── Provider ─────────────────────────────────────────────────────────────────

type TProps = {
	children: ReactNode
	connectionId: string | null
}

export function QueryTabProvider({ children, connectionId }: TProps) {
	const initialState = function (): TabState {
		const loaded = loadTabsFromStorage(connectionId)
		if (loaded) return loaded

		const defaultTab = createDefaultTab(connectionId)
		return { tabs: [defaultTab], activeTabId: defaultTab.id }
	}

	const [state, dispatch] = useReducer(tabReducer, undefined, initialState)

	// The connection whose tabs are actually in `state`. Effects run in
	// declaration order, so on a connectionId change the persist effect below
	// would otherwise write the outgoing connection's tabs under the incoming
	// connection's key, destroying its saved queries before the load effect runs.
	const loadedConnectionIdRef = useRef(connectionId)

	const pendingPersistRef = useRef<PersistSnapshot | null>(null)
	const lastScheduledPersistRef = useRef<PersistSnapshot | null>(null)
	const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	const flushPersist = useCallback(function () {
		if (persistTimerRef.current !== null) {
			clearTimeout(persistTimerRef.current)
			persistTimerRef.current = null
		}
		const pending = pendingPersistRef.current
		if (!pending) return
		pendingPersistRef.current = null
		saveTabsToStorage(pending.connectionId, pending.state)
	}, [])

	useEffect(
		function flushOnConnectionChangeOrUnmount() {
			return flushPersist
		},
		[connectionId, flushPersist]
	)

	useEffect(
		function flushBeforePageUnload() {
			window.addEventListener('pagehide', flushPersist)
			window.addEventListener('beforeunload', flushPersist)
			return function () {
				window.removeEventListener('pagehide', flushPersist)
				window.removeEventListener('beforeunload', flushPersist)
			}
		},
		[flushPersist]
	)

	useEffect(
		function schedulePersist() {
			if (loadedConnectionIdRef.current !== connectionId) return
			const previous = lastScheduledPersistRef.current
			if (
				previous &&
				previous.connectionId === connectionId &&
				!hasPersistedChange(previous.state, state)
			) {
				return
			}

			const snapshot = { connectionId, state }
			lastScheduledPersistRef.current = snapshot
			pendingPersistRef.current = snapshot
			if (persistTimerRef.current !== null) clearTimeout(persistTimerRef.current)
			persistTimerRef.current = setTimeout(flushPersist, PERSIST_DEBOUNCE_MS)
		},
		[state, connectionId, flushPersist]
	)

	// When connectionId changes, load or create fresh tabs
	useEffect(
		function () {
			if (loadedConnectionIdRef.current === connectionId) return
			const loaded = loadTabsFromStorage(connectionId)
			if (loaded) {
				dispatch({ type: 'LOAD_TABS', tabs: loaded.tabs, activeTabId: loaded.activeTabId })
			} else {
				const defaultTab = createDefaultTab(connectionId)
				dispatch({ type: 'LOAD_TABS', tabs: [defaultTab], activeTabId: defaultTab.id })
			}
			loadedConnectionIdRef.current = connectionId
		},
		[connectionId]
	)

	const activeTab =
		state.tabs.find(function (t) {
			return t.id === state.activeTabId
		}) || state.tabs[0]

	const addTab = useCallback(
		function () {
			dispatch({ type: 'ADD_TAB', connectionId })
		},
		[connectionId]
	)

	const closeTab = useCallback(function (tabId: string) {
		dispatch({ type: 'CLOSE_TAB', tabId })
	}, [])

	const restoreTab = useCallback(
		(tab: QueryTab, index: number) => {
			if (loadedConnectionIdRef.current === connectionId) {
				dispatch({ type: 'RESTORE_TAB', tab, index })
				return
			}
			const stored = loadTabsFromStorage(connectionId)
			if (stored) saveTabsToStorage(connectionId, insertTab(stored, tab, index))
		},
		[connectionId]
	)

	const setActiveTab = useCallback(function (tabId: string) {
		dispatch({ type: 'SET_ACTIVE_TAB', tabId })
	}, [])

	const renameTab = useCallback(function (tabId: string, title: string) {
		dispatch({ type: 'RENAME_TAB', tabId, title })
	}, [])

	const updateTabContent = useCallback(function (
		tabId: string,
		field: 'sqlContent' | 'drizzleContent',
		value: string
	) {
		dispatch({ type: 'UPDATE_TAB_CONTENT', tabId, field, value })
	}, [])

	const setTabMode = useCallback(function (tabId: string, mode: 'sql' | 'drizzle' | 'prisma') {
		dispatch({ type: 'SET_TAB_MODE', tabId, mode })
	}, [])

	const setTabResult = useCallback(function (tabId: string, result: SqlQueryResult | null) {
		dispatch({ type: 'SET_TAB_RESULT', tabId, result })
	}, [])

	const patchTabResult = useCallback(function (
		tabId: string,
		updater: (current: SqlQueryResult | null) => SqlQueryResult | null
	) {
		dispatch({ type: 'PATCH_TAB_RESULT', tabId, updater })
	}, [])

	const setTabExecuting = useCallback(function (tabId: string, isExecuting: boolean) {
		dispatch({ type: 'SET_TAB_EXECUTING', tabId, isExecuting })
	}, [])

	const setTabViewMode = useCallback(function (tabId: string, viewMode: ResultViewMode) {
		dispatch({ type: 'SET_TAB_VIEW_MODE', tabId, viewMode })
	}, [])

	const setTabChartConfig = useCallback(function (
		tabId: string,
		chartConfig: ResultChartConfig | null
	) {
		dispatch({ type: 'SET_TAB_CHART_CONFIG', tabId, chartConfig })
	}, [])

	const setTabHistoryEntry = useCallback(function (tabId: string, historyEntryId: string | null) {
		dispatch({ type: 'SET_TAB_HISTORY_ENTRY', tabId, historyEntryId })
	}, [])

	const setTabSnippet = useCallback(
		(tabId: string, mode: SnippetMode, snippetId: string | null) => {
			dispatch({ type: 'SET_TAB_SNIPPET', tabId, mode, snippetId })
		},
		[]
	)

	const forgetSnippet = useCallback((snippetId: string) => {
		dispatch({ type: 'FORGET_SNIPPET', snippetId })
	}, [])

	const autoTitleTab = useCallback(function (tabId: string, query: string) {
		dispatch({ type: 'AUTO_TITLE', tabId, query })
	}, [])

	const reorderTabs = useCallback(function (fromIndex: number, toIndex: number) {
		dispatch({ type: 'REORDER_TABS', fromIndex, toIndex })
	}, [])

	const duplicateTab = useCallback(function (tabId: string) {
		dispatch({ type: 'DUPLICATE_TAB', tabId })
	}, [])

	const nextTab = useCallback(
		function () {
			const idx = state.tabs.findIndex(function (t) {
				return t.id === state.activeTabId
			})
			const nextIdx = (idx + 1) % state.tabs.length
			dispatch({ type: 'SET_ACTIVE_TAB', tabId: state.tabs[nextIdx].id })
		},
		[state.tabs, state.activeTabId]
	)

	const prevTab = useCallback(
		function () {
			const idx = state.tabs.findIndex(function (t) {
				return t.id === state.activeTabId
			})
			const prevIdx = (idx - 1 + state.tabs.length) % state.tabs.length
			dispatch({ type: 'SET_ACTIVE_TAB', tabId: state.tabs[prevIdx].id })
		},
		[state.tabs, state.activeTabId]
	)

	const goToTab = useCallback(
		function (index: number) {
			if (index >= 0 && index < state.tabs.length) {
				dispatch({ type: 'SET_ACTIVE_TAB', tabId: state.tabs[index].id })
			}
		},
		[state.tabs]
	)

	const value: TabContextValue = useMemo(
		() => ({
			tabs: state.tabs,
			activeTabId: state.activeTabId,
			activeTab,
			addTab,
			closeTab,
			restoreTab,
			setActiveTab,
			renameTab,
			updateTabContent,
			setTabMode,
			setTabResult,
			patchTabResult,
			setTabExecuting,
			setTabViewMode,
			setTabChartConfig,
			setTabHistoryEntry,
			setTabSnippet,
			forgetSnippet,
			autoTitleTab,
			reorderTabs,
			duplicateTab,
			nextTab,
			prevTab,
			goToTab
		}),
		[
			state.tabs,
			state.activeTabId,
			activeTab,
			addTab,
			closeTab,
			restoreTab,
			setActiveTab,
			renameTab,
			updateTabContent,
			setTabMode,
			setTabResult,
			patchTabResult,
			setTabExecuting,
			setTabViewMode,
			setTabChartConfig,
			setTabHistoryEntry,
			setTabSnippet,
			forgetSnippet,
			autoTitleTab,
			reorderTabs,
			duplicateTab,
			nextTab,
			prevTab,
			goToTab
		]
	)

	return <TabContext.Provider value={value}>{children}</TabContext.Provider>
}

export function useQueryTabs(): TabContextValue {
	const context = useContext(TabContext)
	if (!context) {
		throw new Error('useQueryTabs must be used within a QueryTabProvider')
	}
	return context
}
