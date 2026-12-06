import {
	APP_SHORTCUTS,
	SHORTCUT_CATEGORIES,
	formatShortcutList,
	type ShortcutDefinition,
	type ShortcutName
} from '@studio/core/shortcuts'
import { isMacOS } from '@studio/components/window-controls'
import { SETTINGS_SECTIONS, type SettingsSectionId } from './sections'

export type SettingsSearchResult = {
	id: string
	sectionId: SettingsSectionId
	title: string
	description: string
	kind: 'section' | 'setting' | 'shortcut'
	focusId: string
	keywords: string[]
	shortcutName?: ShortcutName
}

export type SearchSettingsOptions = {
	isMac?: boolean
}

type SettingEntry = Omit<SettingsSearchResult, 'id' | 'kind'>

const SETTING_ENTRIES: SettingEntry[] = [
	{
		sectionId: 'general',
		title: 'Show toasts',
		description: 'Short messages in the corner after saves, copies and exports',
		focusId: 'general-show-toasts',
		keywords: ['notifications', 'toast', 'alerts']
	},
	{
		sectionId: 'general',
		title: 'Reduce motion',
		description: 'Minimize animations and transitions across Dora',
		focusId: 'general-reduce-motion',
		keywords: ['accessibility', 'animation', 'animations', 'transitions', 'motion']
	},
	{
		sectionId: 'general',
		title: 'Hide AI',
		description: 'Remove every AI entry point from the app',
		focusId: 'general-hide-ai',
		keywords: ['ai', 'assistant', 'disable ai']
	},
	{
		sectionId: 'appearance',
		title: 'Follow system theme',
		description: 'Switch automatically between light and dark themes with OS appearance',
		focusId: 'appearance-follow-system',
		keywords: ['os', 'system', 'auto', 'theme', 'dark mode', 'light mode']
	},
	{
		sectionId: 'appearance',
		title: 'Theme',
		description: 'Color scheme for the whole app',
		focusId: 'appearance-theme',
		keywords: ['dark', 'light', 'midnight', 'forest', 'bloom', 'claude', 'night', 'colors']
	},
	{
		sectionId: 'appearance',
		title: 'Color shift',
		description: 'Rotate the hue of tinted themes',
		focusId: 'appearance-color-shift',
		keywords: ['hue', 'tint', 'colors']
	},
	{
		sectionId: 'appearance',
		title: 'App typography',
		description: 'Font pairing for the interface and for code',
		focusId: 'appearance-typography',
		keywords: ['font', 'typeface', 'serif', 'mono', 'inter', 'plex', 'nunito']
	},
	{
		sectionId: 'appearance',
		title: 'UI density',
		description: 'Spacing across sidebars, panels and toolbars',
		focusId: 'appearance-density',
		keywords: ['compact', 'comfortable', 'spacious', 'spacing', 'density']
	},
	{
		sectionId: 'appearance',
		title: 'Interface zoom',
		description: 'Scale of the whole interface',
		focusId: 'appearance-zoom',
		keywords: ['zoom', 'scale', 'size', 'bigger', 'smaller']
	},
	{
		sectionId: 'appearance',
		title: 'Window controls',
		description: 'Custom buttons or macOS-style traffic lights',
		focusId: 'appearance-window-controls',
		keywords: ['titlebar', 'traffic lights', 'macos', 'buttons']
	},
	{
		sectionId: 'appearance',
		title: 'Window controls position',
		description: 'Show the window controls on the left or right',
		focusId: 'appearance-window-controls-position',
		keywords: ['titlebar', 'traffic lights', 'left', 'right', 'buttons']
	},
	{
		sectionId: 'editor',
		title: 'Font size',
		description: 'Size of text in the SQL editor',
		focusId: 'editor-font-size',
		keywords: ['typography', 'code', 'text size']
	},
	{
		sectionId: 'editor',
		title: 'Syntax theme',
		description: 'Colors used for SQL highlighting',
		focusId: 'editor-syntax-theme',
		keywords: ['theme', 'highlighting', 'colors', 'dracula', 'nord', 'monokai', 'github']
	},
	{
		sectionId: 'editor',
		title: 'Font ligatures',
		description: 'Combine multi-character operators like !=, >= and ->',
		focusId: 'editor-font-ligatures',
		keywords: ['ligatures', 'font', 'operators', 'typography']
	},
	{
		sectionId: 'editor',
		title: 'Tab size',
		description: 'Number of spaces inserted for each indentation level',
		focusId: 'editor-tab-size',
		keywords: ['indent', 'indentation', 'spaces', 'tab']
	},
	{
		sectionId: 'editor',
		title: 'Word wrap',
		description: 'Wrap long SQL statements at the editor viewport edge',
		focusId: 'editor-word-wrap',
		keywords: ['wrap', 'lines', 'overflow', 'sql']
	},
	{
		sectionId: 'editor',
		title: 'Line numbers',
		description: 'Show line numbers in the left gutter',
		focusId: 'editor-line-numbers',
		keywords: ['gutter', 'lines', 'numbers']
	},
	{
		sectionId: 'editor',
		title: 'Minimap',
		description: 'Show a scaled code overview along the right scrollbar',
		focusId: 'editor-minimap',
		keywords: ['minimap', 'overview', 'scrollbar']
	},
	{
		sectionId: 'editor',
		title: 'Vim keybindings',
		description: 'Modal editing with Vim motions in the SQL editor',
		focusId: 'editor-vim-keybindings',
		keywords: ['vim', 'keyboard', 'mode', 'modal']
	},
	{
		sectionId: 'data-grid',
		title: 'Default page size',
		description: 'Number of rows fetched per page when opening a table',
		focusId: 'data-grid-page-size',
		keywords: ['rows', 'pagination', 'limit', 'page size', 'table']
	},
	{
		sectionId: 'data-grid',
		title: 'Selection bar',
		description: 'Style of the bar that appears when rows are selected',
		focusId: 'data-grid-selection-bar',
		keywords: ['rows', 'selection', 'layout', 'floating']
	},
	{
		sectionId: 'data-grid',
		title: 'Default dry-edit mode',
		description: 'Stage inline edits for review before committing SQL changes',
		focusId: 'data-grid-dry-edit',
		keywords: ['dry edit', 'stage', 'preview', 'pending edits', 'safe']
	},
	{
		sectionId: 'data-grid',
		title: 'Date & time format',
		description: 'How timestamp and date values are displayed in grid cells',
		focusId: 'data-grid-date-format',
		keywords: ['date', 'time', 'timestamp', 'iso', 'local', 'relative']
	},
	{
		sectionId: 'keybindings',
		title: 'Reset all shortcuts',
		description: 'Drop every custom shortcut',
		focusId: 'keybindings-reset-all',
		keywords: ['reset', 'default', 'shortcuts']
	},
	{
		sectionId: 'connections',
		title: 'On launch',
		description: 'Reconnect to the last database or start empty',
		focusId: 'connections-startup',
		keywords: ['startup', 'launch', 'restore', 'database', 'auto-connect']
	},
	{
		sectionId: 'connections',
		title: 'Restore tabs on launch',
		description: 'Reopen tabs from the last session',
		focusId: 'connections-restore-tabs',
		keywords: ['tabs', 'session', 'launch']
	},
	{
		sectionId: 'connections',
		title: 'Confirm before delete',
		description: 'Ask before deleting rows, tables and other destructive changes',
		focusId: 'connections-confirm-delete',
		keywords: ['delete', 'destructive', 'danger', 'confirm']
	},
	{
		sectionId: 'integrations',
		title: 'Neon',
		description: 'Neon account token',
		focusId: 'integrations-neon',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'integrations',
		title: 'Vercel',
		description: 'Vercel account token',
		focusId: 'integrations-vercel',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'integrations',
		title: 'Turso',
		description: 'Turso account token',
		focusId: 'integrations-turso',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'integrations',
		title: 'PlanetScale',
		description: 'PlanetScale account token',
		focusId: 'integrations-planetscale',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'integrations',
		title: 'Supabase',
		description: 'Supabase account token',
		focusId: 'integrations-supabase',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'integrations',
		title: 'Cloudflare',
		description: 'Cloudflare account token',
		focusId: 'integrations-cloudflare',
		keywords: ['token', 'disconnect', 'account', 'd1']
	},
	{
		sectionId: 'integrations',
		title: 'Xata',
		description: 'Xata account token',
		focusId: 'integrations-xata',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'integrations',
		title: 'PostHog',
		description: 'PostHog account token',
		focusId: 'integrations-posthog',
		keywords: ['token', 'disconnect', 'account']
	},
	{
		sectionId: 'agent-access',
		title: 'Enable agent access',
		description: 'Let coding agents use granted connections through MCP',
		focusId: 'agent-access-enabled',
		keywords: ['mcp', 'agent', 'claude', 'cursor', 'codex']
	},
	{
		sectionId: 'agent-access',
		title: 'Connection permissions',
		description: 'Choose what agents can do per connection',
		focusId: 'agent-access-connections',
		keywords: ['read', 'write', 'propose', 'grant']
	},
	{
		sectionId: 'ai-providers',
		title: 'Active provider',
		description: 'Which AI service answers questions and writes SQL',
		focusId: 'ai-provider-provider',
		keywords: ['openai', 'anthropic', 'gemini', 'groq', 'deepseek', 'ollama', 'openrouter']
	},
	{
		sectionId: 'ai-providers',
		title: 'Model',
		description: 'Model used for the assistant and SQL generation',
		focusId: 'ai-provider-model',
		keywords: ['llm', 'gpt', 'claude', 'llama', 'custom model']
	},
	{
		sectionId: 'ai-providers',
		title: 'Ollama endpoint',
		description: 'Address of the local Ollama server',
		focusId: 'ai-provider-endpoint',
		keywords: ['url', 'host', 'port', 'local', '11434']
	},
	{
		sectionId: 'ai-providers',
		title: 'API key status',
		description: 'Whether a key is stored for this provider',
		focusId: 'ai-provider-key',
		keywords: ['token', 'secret']
	},
	{
		sectionId: 'ai-providers',
		title: 'Test connection',
		description: 'Check that the provider responds',
		focusId: 'ai-provider-test',
		keywords: ['ping', 'latency']
	},
	{
		sectionId: 'ai-providers',
		title: 'API keys',
		description: 'Encrypted API keys per provider',
		focusId: 'ai-keys',
		keywords: ['api key', 'secret', 'token', 'credentials']
	},
	{
		sectionId: 'ai-models',
		title: 'Local models',
		description: 'Ollama status, pulls and installed models',
		focusId: 'ai-local-models',
		keywords: ['ollama', 'download', 'install', 'pull']
	},
	{
		sectionId: 'ai-models',
		title: 'Usage',
		description: 'Token totals, estimated cost and recent requests',
		focusId: 'ai-usage',
		keywords: ['usage', 'tokens', 'cost', 'requests']
	},
	{
		sectionId: 'privacy',
		title: 'Privacy mode',
		description: 'Hide all cell values in tables and query results',
		focusId: 'privacy-mask',
		keywords: ['privacy', 'mask', 'hide', 'redact', 'blur', 'sensitive', 'screenshot']
	},
	{
		sectionId: 'privacy',
		title: 'Remember table contents',
		description: 'Cache the last viewed page of each table on this device',
		focusId: 'privacy-persist-snapshots',
		keywords: ['cache', 'snapshot', 'restart']
	},
	{
		sectionId: 'privacy',
		title: 'Share anonymous usage data',
		description: 'Send anonymous product events that show which features get used',
		focusId: 'privacy-analytics',
		keywords: ['analytics', 'telemetry', 'tracking', 'opt out']
	},
	{
		sectionId: 'maintenance',
		title: 'Updates',
		description: 'Check for, install and snooze app updates',
		focusId: 'maintenance-updates',
		keywords: ['update', 'upgrade', 'version', 'release', 'check automatically']
	},
	{
		sectionId: 'maintenance',
		title: 'Storage',
		description: 'Database file Dora keeps its data in, and switching between them',
		focusId: 'maintenance-storage',
		keywords: ['database', 'location', 'switch', 'file', 'path']
	},
	{
		sectionId: 'maintenance',
		title: 'Cached data on this device',
		description: 'Clear table snapshots, SQL query history and AI chat threads',
		focusId: 'maintenance-cache-cleanup',
		keywords: ['cache', 'clear', 'snapshots', 'query history', 'ai chats', 'cleanup']
	},
	{
		sectionId: 'maintenance',
		title: 'Export & import settings',
		description: 'Back up or restore preferences, appearance and shortcut overrides as JSON',
		focusId: 'maintenance-settings-backup',
		keywords: ['backup', 'export', 'import', 'json', 'restore']
	},
	{
		sectionId: 'maintenance',
		title: 'Performance diagnostics',
		description: 'Inspect backend query timings and process memory usage',
		focusId: 'maintenance-diagnostics',
		keywords: ['performance', 'diagnostics', 'memory', 'timings', 'telemetry']
	},
	{
		sectionId: 'maintenance',
		title: 'Build cache',
		description: 'Inspect and clean Cargo target artifacts',
		focusId: 'maintenance-build-cache',
		keywords: ['cargo', 'target', 'bundle', 'cache', 'clean', 'size']
	},
	{
		sectionId: 'about',
		title: 'Version',
		description: 'The installed Dora version and diagnostic info',
		focusId: 'about-version',
		keywords: ['version', 'release', 'copy info']
	},
	{
		sectionId: 'about',
		title: 'Changelog',
		description: 'What changed in each release',
		focusId: 'about-changelog',
		keywords: ['changelog', 'release notes']
	},
	{
		sectionId: 'about',
		title: 'Source code',
		description: 'Dora on GitHub, GPL-3.0 licence',
		focusId: 'about-source',
		keywords: ['github', 'license', 'licence', 'gpl', 'open source']
	},
	{
		sectionId: 'about',
		title: 'Report a problem',
		description: 'Open an issue on GitHub',
		focusId: 'about-issues',
		keywords: ['bug', 'issue', 'feedback', 'support']
	},
	{
		sectionId: 'about',
		title: 'Welcome tour',
		description: 'Show the onboarding tour again',
		focusId: 'about-tour',
		keywords: ['tour', 'onboarding', 'welcome', 'intro']
	}
]

function shortcutCategory(name: ShortcutName) {
	return Object.entries(SHORTCUT_CATEGORIES).find(([, names]) => names.includes(name))?.[0]
}

function shortcutResults(
	shortcuts: Record<ShortcutName, ShortcutDefinition>
): SettingsSearchResult[] {
	return Object.entries(shortcuts).map(([name, definition]) => {
		const shortcutName = name as ShortcutName
		const category = shortcutCategory(shortcutName)
		const combos = Array.isArray(definition.combo)
			? definition.combo.join(' ')
			: definition.combo
		return {
			id: `shortcut-${name}`,
			sectionId: 'keybindings',
			title: definition.description,
			description: [formatShortcutList(definition.combo), definition.scope, category]
				.filter(Boolean)
				.join(' · '),
			kind: 'shortcut',
			focusId: `shortcut-${name}`,
			shortcutName,
			keywords: [name, combos, definition.scope ?? '', category ?? '']
		}
	})
}

function sectionResults(): SettingsSearchResult[] {
	return Object.values(SETTINGS_SECTIONS).map((section) => ({
		id: `section-${section.id}`,
		sectionId: section.id,
		title: section.title,
		description: section.description,
		kind: 'section',
		focusId: `section-${section.id}`,
		keywords: section.keywords
	}))
}

const MACOS_HIDDEN_FOCUS_IDS = new Set([
	'appearance-window-controls',
	'appearance-window-controls-position'
])

function settingResults(isMac: boolean): SettingsSearchResult[] {
	const entries = isMac
		? SETTING_ENTRIES.filter((entry) => !MACOS_HIDDEN_FOCUS_IDS.has(entry.focusId))
		: SETTING_ENTRIES
	return entries.map((entry) => ({
		...entry,
		id: `setting-${entry.focusId}`,
		kind: 'setting'
	}))
}

function searchText(result: SettingsSearchResult) {
	const sectionTitle = SETTINGS_SECTIONS[result.sectionId].title
	return [result.title, result.description, sectionTitle, ...result.keywords]
		.join(' ')
		.toLowerCase()
}

/**
 * @name searchSettings
 * @description Returns every section, setting and shortcut whose title, description,
 * section name or keywords contain all query tokens. An empty query returns no results.
 *
 * @example
 * const hits = searchSettings('vim', APP_SHORTCUTS)
 * hits[0].focusId // 'editor-vim-keybindings'
 */
export function searchSettings(
	query: string,
	shortcuts: Record<ShortcutName, ShortcutDefinition> = APP_SHORTCUTS,
	options: SearchSettingsOptions = {}
): SettingsSearchResult[] {
	const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
	if (tokens.length === 0) return []
	const isMac = options.isMac ?? isMacOS()
	return [...settingResults(isMac), ...shortcutResults(shortcuts), ...sectionResults()].filter(
		(result) => {
			const haystack = searchText(result)
			return tokens.every((token) => haystack.includes(token))
		}
	)
}

export type SettingsSearchFilter = {
	sections: ReadonlySet<SettingsSectionId>
	rows: ReadonlyMap<SettingsSectionId, ReadonlySet<string>>
	total: number
}

/**
 * @name buildSearchFilter
 * @description Groups search results per section for in-place filtering. A section with
 * matching settings or shortcuts shows only those rows; a section that only matched on its
 * own title or keywords has no row entry and shows everything.
 *
 * @example
 * const filter = buildSearchFilter(searchSettings('vim'))
 * filter.rows.get('editor') // Set { 'editor-vim-keybindings' }
 */
export function buildSearchFilter(results: SettingsSearchResult[]): SettingsSearchFilter {
	const sections = new Set<SettingsSectionId>()
	const rows = new Map<SettingsSectionId, Set<string>>()
	for (const result of results) {
		sections.add(result.sectionId)
		if (result.kind === 'section') continue
		const focusIds = rows.get(result.sectionId) ?? new Set<string>()
		focusIds.add(result.focusId)
		rows.set(result.sectionId, focusIds)
	}
	let total = 0
	for (const id of sections) total += rows.get(id)?.size ?? 1
	return { sections, rows, total }
}
