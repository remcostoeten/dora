import {
	BarChart3,
	Bot,
	Cable,
	Code2,
	Info,
	Keyboard,
	Link2,
	Palette,
	Plug,
	ShieldCheck,
	SlidersHorizontal,
	Table2,
	Wrench,
	type LucideIcon
} from 'lucide-react'

export type SettingsSectionId =
	| 'general'
	| 'appearance'
	| 'editor'
	| 'data-grid'
	| 'keybindings'
	| 'connections'
	| 'integrations'
	| 'agent-access'
	| 'ai-providers'
	| 'ai-models'
	| 'privacy'
	| 'maintenance'
	| 'about'

export type SettingsSection = {
	id: SettingsSectionId
	title: string
	description: string
	icon: LucideIcon
	keywords: string[]
}

type SettingsGroup = {
	label: string
	items: SettingsSectionId[]
}

export const AI_SECTION_IDS: ReadonlySet<SettingsSectionId> = new Set(['ai-providers', 'ai-models'])

export const SETTINGS_SECTIONS: Record<SettingsSectionId, SettingsSection> = {
	general: {
		id: 'general',
		title: 'General',
		description: 'Notifications and the AI assistant.',
		icon: SlidersHorizontal,
		keywords: ['toast', 'notifications', 'assistant']
	},
	appearance: {
		id: 'appearance',
		title: 'Appearance',
		description: 'Theme, color shift, typography, zoom and window controls.',
		icon: Palette,
		keywords: ['theme', 'typography', 'colors', 'font', 'hue', 'zoom', 'scale', 'window']
	},
	editor: {
		id: 'editor',
		title: 'Editor',
		description: 'Font size, syntax theme and Vim mode in the SQL editor.',
		icon: Code2,
		keywords: ['font', 'theme', 'vim', 'code', 'sql']
	},
	'data-grid': {
		id: 'data-grid',
		title: 'Data grid',
		description: 'How rows and selections look in tables and query results.',
		icon: Table2,
		keywords: ['table', 'rows', 'selection', 'grid']
	},
	keybindings: {
		id: 'keybindings',
		title: 'Keybindings',
		description: 'Keyboard shortcuts and your overrides.',
		icon: Keyboard,
		keywords: ['keyboard', 'hotkeys', 'keymap', 'keybinding', 'shortcuts']
	},
	connections: {
		id: 'connections',
		title: 'Connections',
		description: 'What opens on launch, and confirmations before destructive changes.',
		icon: Plug,
		keywords: ['launch', 'startup', 'restore', 'connect', 'open', 'delete', 'confirm']
	},
	integrations: {
		id: 'integrations',
		title: 'Integrations',
		description: 'Accounts Dora uses to list and import databases.',
		icon: Link2,
		keywords: [
			'neon',
			'vercel',
			'turso',
			'planetscale',
			'supabase',
			'cloudflare',
			'd1',
			'xata',
			'posthog',
			'token',
			'account',
			'disconnect'
		]
	},
	'agent-access': {
		id: 'agent-access',
		title: 'Agent access',
		description: 'Let coding agents use connections through MCP.',
		icon: Cable,
		keywords: ['mcp', 'agent', 'claude', 'cursor', 'codex', 'permission', 'proposal']
	},
	'ai-providers': {
		id: 'ai-providers',
		title: 'Providers',
		description: 'Which AI service answers, its model and its API key.',
		icon: Bot,
		keywords: [
			'openai',
			'anthropic',
			'gemini',
			'groq',
			'deepseek',
			'kimi',
			'glm',
			'qwen',
			'openrouter',
			'ollama',
			'model',
			'api key',
			'secret',
			'token',
			'credentials'
		]
	},
	'ai-models': {
		id: 'ai-models',
		title: 'Models and usage',
		description: 'Local Ollama models, token totals and recent requests.',
		icon: BarChart3,
		keywords: ['ollama', 'download', 'install', 'model', 'usage', 'tokens', 'cost', 'requests']
	},
	privacy: {
		id: 'privacy',
		title: 'Privacy',
		description: 'What Dora shows, stores on this device and reports.',
		icon: ShieldCheck,
		keywords: ['privacy', 'mask', 'hide', 'cache', 'analytics', 'telemetry']
	},
	maintenance: {
		id: 'maintenance',
		title: 'Maintenance',
		description: 'Updates and where Dora keeps its data.',
		icon: Wrench,
		keywords: [
			'update',
			'upgrade',
			'version',
			'release',
			'storage',
			'database',
			'location',
			'cargo',
			'build cache'
		]
	},
	about: {
		id: 'about',
		title: 'About',
		description: 'Version, changelog, licence and the welcome tour.',
		icon: Info,
		keywords: ['version', 'changelog', 'license', 'licence', 'tour', 'onboarding', 'welcome']
	}
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
	{
		label: 'Preferences',
		items: ['general', 'appearance', 'editor', 'data-grid', 'keybindings']
	},
	{ label: 'Data', items: ['connections', 'integrations', 'agent-access'] },
	{ label: 'AI', items: ['ai-providers', 'ai-models'] },
	{ label: 'More', items: ['privacy', 'maintenance', 'about'] }
]

export function groupLabelOf(id: SettingsSectionId) {
	return SETTINGS_GROUPS.find((group) => group.items.includes(id))?.label ?? ''
}
