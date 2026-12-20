import {
	createContext,
	useContext,
	useEffect,
	useState,
	ReactNode,
	useCallback,
	useMemo,
	useRef
} from 'react'
import { commands } from '@studio/lib/bindings'
import {
	configureTableSnapshotPersistence,
	readBootstrappedSettings
} from '@studio/core/workspace-store'
import { setDefaultDryEditMode } from '@studio/core/pending-edits'
import { MonacoTheme } from './editor-themes'

export type EditorTheme = 'auto' | MonacoTheme
export type EditorTabSize = 2 | 4
export type GridPageSize = 25 | 50 | 100 | 250
export type GridDateFormat = 'iso' | 'local' | 'relative'

export type SettingsState = {
	confirmBeforeDelete: boolean
	editorFontSize: number
	editorTheme: EditorTheme
	editorTabSize: EditorTabSize
	editorWordWrap: boolean
	editorLineNumbers: boolean
	editorMinimap: boolean
	editorFontLigatures: boolean
	enableVimMode: boolean
	gridDefaultPageSize: GridPageSize
	gridDefaultDryEditMode: boolean
	gridDateFormat: GridDateFormat
	hideAi: boolean
	persistTableSnapshots: boolean
	privacyMaskData: boolean
	reduceMotion: boolean
	restoreLastConnection: boolean
	restoreTabsOnLaunch: boolean
	startupConnectionMode: 'auto' | 'empty'
	lastConnectionId: string | null
	lastTableId: string | null
	lastRowPK: string | number | null
	selectionBarStyle: 'floating' | 'static'
	showToasts: boolean
	windowControlsStyle: 'custom' | 'macos'
	windowControlsPosition: 'left' | 'right'
}

export const DEFAULT_SETTINGS: SettingsState = {
	confirmBeforeDelete: true,
	editorFontSize: 14,
	editorTheme: 'auto',
	editorTabSize: 2,
	editorWordWrap: false,
	editorLineNumbers: true,
	editorMinimap: false,
	editorFontLigatures: true,
	enableVimMode: false,
	gridDefaultPageSize: 50,
	gridDefaultDryEditMode: false,
	gridDateFormat: 'iso',
	hideAi: false,
	persistTableSnapshots: true,
	privacyMaskData: false,
	reduceMotion: false,
	restoreLastConnection: true,
	restoreTabsOnLaunch: true,
	startupConnectionMode: 'auto',
	lastConnectionId: null,
	lastTableId: null,
	lastRowPK: null,
	selectionBarStyle: 'static',
	showToasts: true,
	windowControlsStyle: 'custom',
	windowControlsPosition: 'right'
}

const STORAGE_KEY = 'ui_settings'
const EDITOR_THEMES: ReadonlySet<EditorTheme> = new Set([
	'auto',
	'vs',
	'vs-dark',
	'dracula',
	'nord',
	'monokai',
	'github-dark',
	'github-light'
])
const EDITOR_TAB_SIZES: ReadonlySet<EditorTabSize> = new Set([2, 4])
const GRID_PAGE_SIZES: ReadonlySet<GridPageSize> = new Set([25, 50, 100, 250])
const GRID_DATE_FORMATS: ReadonlySet<GridDateFormat> = new Set(['iso', 'local', 'relative'])
const SELECTION_BAR_STYLES: ReadonlySet<SettingsState['selectionBarStyle']> = new Set([
	'floating',
	'static'
])
const STARTUP_CONNECTION_MODES: ReadonlySet<SettingsState['startupConnectionMode']> = new Set([
	'auto',
	'empty'
])

function isTauriRuntime(): boolean {
	return (
		typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window)
	)
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value : null
}

function optionalRowPk(value: unknown): string | number | null {
	if (typeof value === 'string' || typeof value === 'number') return value
	return null
}

function clampEditorFontSize(value: unknown): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS.editorFontSize
	return Math.min(24, Math.max(10, Math.round(value)))
}

export function sanitizeSettings(value: unknown): SettingsState {
	if (!isRecord(value)) return DEFAULT_SETTINGS

	const startupConnectionMode = STARTUP_CONNECTION_MODES.has(
		value.startupConnectionMode as SettingsState['startupConnectionMode']
	)
		? (value.startupConnectionMode as SettingsState['startupConnectionMode'])
		: typeof value.restoreLastConnection === 'boolean'
			? value.restoreLastConnection
				? 'auto'
				: 'empty'
			: DEFAULT_SETTINGS.startupConnectionMode

	return {
		confirmBeforeDelete:
			typeof value.confirmBeforeDelete === 'boolean'
				? value.confirmBeforeDelete
				: DEFAULT_SETTINGS.confirmBeforeDelete,
		editorFontSize: clampEditorFontSize(value.editorFontSize),
		editorTheme: EDITOR_THEMES.has(value.editorTheme as EditorTheme)
			? (value.editorTheme as EditorTheme)
			: DEFAULT_SETTINGS.editorTheme,
		editorTabSize: EDITOR_TAB_SIZES.has(value.editorTabSize as EditorTabSize)
			? (value.editorTabSize as EditorTabSize)
			: DEFAULT_SETTINGS.editorTabSize,
		editorWordWrap:
			typeof value.editorWordWrap === 'boolean'
				? value.editorWordWrap
				: DEFAULT_SETTINGS.editorWordWrap,
		editorLineNumbers:
			typeof value.editorLineNumbers === 'boolean'
				? value.editorLineNumbers
				: DEFAULT_SETTINGS.editorLineNumbers,
		editorMinimap:
			typeof value.editorMinimap === 'boolean'
				? value.editorMinimap
				: DEFAULT_SETTINGS.editorMinimap,
		editorFontLigatures:
			typeof value.editorFontLigatures === 'boolean'
				? value.editorFontLigatures
				: DEFAULT_SETTINGS.editorFontLigatures,
		enableVimMode:
			typeof value.enableVimMode === 'boolean'
				? value.enableVimMode
				: DEFAULT_SETTINGS.enableVimMode,
		gridDefaultPageSize: GRID_PAGE_SIZES.has(value.gridDefaultPageSize as GridPageSize)
			? (value.gridDefaultPageSize as GridPageSize)
			: DEFAULT_SETTINGS.gridDefaultPageSize,
		gridDefaultDryEditMode:
			typeof value.gridDefaultDryEditMode === 'boolean'
				? value.gridDefaultDryEditMode
				: DEFAULT_SETTINGS.gridDefaultDryEditMode,
		gridDateFormat: GRID_DATE_FORMATS.has(value.gridDateFormat as GridDateFormat)
			? (value.gridDateFormat as GridDateFormat)
			: DEFAULT_SETTINGS.gridDateFormat,
		hideAi: typeof value.hideAi === 'boolean' ? value.hideAi : DEFAULT_SETTINGS.hideAi,
		persistTableSnapshots:
			typeof value.persistTableSnapshots === 'boolean'
				? value.persistTableSnapshots
				: DEFAULT_SETTINGS.persistTableSnapshots,
		privacyMaskData:
			typeof value.privacyMaskData === 'boolean'
				? value.privacyMaskData
				: DEFAULT_SETTINGS.privacyMaskData,
		reduceMotion:
			typeof value.reduceMotion === 'boolean'
				? value.reduceMotion
				: DEFAULT_SETTINGS.reduceMotion,
		restoreLastConnection: startupConnectionMode === 'auto',
		restoreTabsOnLaunch:
			typeof value.restoreTabsOnLaunch === 'boolean'
				? value.restoreTabsOnLaunch
				: DEFAULT_SETTINGS.restoreTabsOnLaunch,
		startupConnectionMode,
		lastConnectionId: optionalString(value.lastConnectionId),
		lastTableId: optionalString(value.lastTableId),
		lastRowPK: optionalRowPk(value.lastRowPK),
		selectionBarStyle: SELECTION_BAR_STYLES.has(
			value.selectionBarStyle as SettingsState['selectionBarStyle']
		)
			? (value.selectionBarStyle as SettingsState['selectionBarStyle'])
			: DEFAULT_SETTINGS.selectionBarStyle,
		showToasts:
			typeof value.showToasts === 'boolean' ? value.showToasts : DEFAULT_SETTINGS.showToasts,
		windowControlsStyle:
			value.windowControlsStyle === 'macos' || value.windowControlsStyle === 'custom'
				? value.windowControlsStyle
				: DEFAULT_SETTINGS.windowControlsStyle,
		windowControlsPosition:
			value.windowControlsPosition === 'left' || value.windowControlsPosition === 'right'
				? value.windowControlsPosition
				: DEFAULT_SETTINGS.windowControlsPosition
	}
}

// ============================================================================
// Settings Context
// ============================================================================

type SettingsContextValue = {
	settings: SettingsState
	isLoading: boolean
	updateSetting: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void
	updateSettings: (partial: Partial<SettingsState>) => void
	/**
	 * Persist a setting WITHOUT re-rendering consumers. For restore-on-launch
	 * keys written on hot paths (row selection, table switches) where the live
	 * value is never read back reactively — only saved for the next launch.
	 */
	persistSetting: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void
	resetSettings: () => void
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

function safeParse(document: string): unknown {
	try {
		return JSON.parse(document)
	} catch (error) {
		console.warn('Failed to parse the bootstrapped settings document:', error)
		return null
	}
}

async function loadSettingsFromBackend(): Promise<SettingsState> {
	if (!isTauriRuntime()) {
		try {
			const stored = window.localStorage.getItem(STORAGE_KEY)
			if (!stored) return DEFAULT_SETTINGS

			const parsed = JSON.parse(stored)
			return sanitizeSettings(parsed)
		} catch (error) {
			console.warn('Failed to load settings from local storage:', error)
			return DEFAULT_SETTINGS
		}
	}

	try {
		const result = await commands.getSetting(STORAGE_KEY)
		if (result.status === 'ok' && result.data) {
			const parsed = JSON.parse(result.data)
			return sanitizeSettings(parsed)
		}
	} catch (error) {
		console.warn('Failed to load settings from backend:', error)
	}
	return DEFAULT_SETTINGS
}

async function saveSettingsToBackend(settings: SettingsState): Promise<void> {
	const sanitized = sanitizeSettings(settings)
	if (!isTauriRuntime()) {
		try {
			window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized))
			return
		} catch (error) {
			console.warn('Failed to save settings to local storage:', error)
			return
		}
	}

	try {
		const serialized = JSON.stringify(sanitized)
		await commands.setSetting(STORAGE_KEY, serialized)
	} catch (error) {
		console.warn('Failed to save settings to backend:', error)
	}
}

// ============================================================================
// Settings Provider
// ============================================================================

type SettingsProviderProps = {
	children: ReactNode
}

export function SettingsProvider({ children }: SettingsProviderProps) {
	// Bootstrap already carried the settings document, so settings resolve on the
	// first render and the shell never paints a loading state for them. Without
	// bootstrap (a failure, or a test rendering the provider directly) this falls
	// back to the async load below.
	const [bootstrapped] = useState(readBootstrappedSettings)
	const [settings, setSettings] = useState<SettingsState>(function () {
		return bootstrapped ? sanitizeSettings(safeParse(bootstrapped)) : DEFAULT_SETTINGS
	})
	const [isLoading, setIsLoading] = useState(bootstrapped === null)
	const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const initialLoadDone = useRef(bootstrapped !== null)
	// Source of truth for persistence. Holds reactive state PLUS keys written
	// through `persistSetting` (which bypass React state on purpose).
	const latestSettingsRef = useRef(settings)

	useEffect(() => {
		if (initialLoadDone.current) return
		async function load() {
			const loaded = await loadSettingsFromBackend()
			latestSettingsRef.current = loaded
			setSettings(loaded)
			setIsLoading(false)
			initialLoadDone.current = true
		}
		load()
	}, [])

	const scheduleSave = useCallback(function scheduleSave() {
		if (!initialLoadDone.current) return

		if (saveTimeoutRef.current) {
			clearTimeout(saveTimeoutRef.current)
		}

		saveTimeoutRef.current = setTimeout(() => {
			saveSettingsToBackend(latestSettingsRef.current)
			saveTimeoutRef.current = null
		}, 300)
	}, [])

	useEffect(() => {
		scheduleSave()

		return () => {
			if (saveTimeoutRef.current) {
				clearTimeout(saveTimeoutRef.current)
			}
		}
	}, [settings, scheduleSave])

	useEffect(
		function syncSnapshotPersistence() {
			configureTableSnapshotPersistence(
				settings.persistTableSnapshots && !settings.privacyMaskData
			)
		},
		[settings.persistTableSnapshots, settings.privacyMaskData]
	)

	useEffect(
		function syncDefaultDryEditMode() {
			setDefaultDryEditMode(settings.gridDefaultDryEditMode)
		},
		[settings.gridDefaultDryEditMode]
	)

	useEffect(
		function syncReduceMotion() {
			if (typeof document === 'undefined') return
			const mediaQuery =
				typeof window !== 'undefined' && typeof window.matchMedia === 'function'
					? window.matchMedia('(prefers-reduced-motion: reduce)')
					: null

			function apply() {
				if (settings.reduceMotion || Boolean(mediaQuery?.matches)) {
					document.documentElement.dataset.reduceMotion = 'true'
				} else {
					delete document.documentElement.dataset.reduceMotion
				}
			}

			apply()

			if (!mediaQuery) return
			if (typeof mediaQuery.addEventListener === 'function') {
				mediaQuery.addEventListener('change', apply)
				return () => mediaQuery.removeEventListener('change', apply)
			}
			if (typeof mediaQuery.addListener === 'function') {
				mediaQuery.addListener(apply)
				return () => mediaQuery.removeListener(apply)
			}
		},
		[settings.reduceMotion]
	)

	useEffect(function flushSettingsBeforeExit() {
		function flush() {
			if (!initialLoadDone.current) return
			if (saveTimeoutRef.current) {
				clearTimeout(saveTimeoutRef.current)
				saveTimeoutRef.current = null
			}
			void saveSettingsToBackend(latestSettingsRef.current)
		}

		window.addEventListener('pagehide', flush)
		window.addEventListener('beforeunload', flush)
		return function cleanup() {
			window.removeEventListener('pagehide', flush)
			window.removeEventListener('beforeunload', flush)
			flush()
		}
	}, [])

	const updateSetting = useCallback(
		<K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
			const next = { ...latestSettingsRef.current, [key]: value }
			latestSettingsRef.current = next
			setSettings(next)
		},
		[]
	)

	const updateSettings = useCallback((partial: Partial<SettingsState>) => {
		const next = { ...latestSettingsRef.current, ...partial }
		latestSettingsRef.current = next
		setSettings(next)
	}, [])

	const persistSetting = useCallback(
		<K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
			if (latestSettingsRef.current[key] === value) return
			latestSettingsRef.current = { ...latestSettingsRef.current, [key]: value }
			scheduleSave()
		},
		[scheduleSave]
	)

	const resetSettings = useCallback(() => {
		const next = { ...DEFAULT_SETTINGS }
		latestSettingsRef.current = next
		setSettings(next)
	}, [])

	const value = useMemo(
		() => ({
			settings,
			isLoading,
			updateSetting,
			updateSettings,
			persistSetting,
			resetSettings
		}),
		[settings, isLoading, updateSetting, updateSettings, persistSetting, resetSettings]
	)

	return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

// ============================================================================
// Hooks
// ============================================================================

export function useSettings(): SettingsContextValue {
	const context = useContext(SettingsContext)
	if (!context) {
		throw new Error('useSettings must be used within a SettingsProvider')
	}
	return context
}

export function useOptionalSettings(): SettingsContextValue | null {
	return useContext(SettingsContext)
}

export function useSetting<K extends keyof SettingsState>(
	key: K
): [SettingsState[K], (value: SettingsState[K]) => void] {
	const { settings, updateSetting } = useSettings()
	const setValue = useCallback(
		(value: SettingsState[K]) => updateSetting(key, value),
		[key, updateSetting]
	)
	return [settings[key], setValue]
}
