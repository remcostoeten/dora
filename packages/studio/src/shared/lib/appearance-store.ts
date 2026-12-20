/**
 * Appearance Store
 * Manages theme, font pair, and UI density preferences with localStorage persistence.
 */

export type Theme =
	| 'dark'
	| 'light'
	| 'midnight'
	| 'forest'
	| 'bloom'
	| 'claude'
	| 'claude-dark'
	| 'night'
export type FontPair = 'system' | 'serif' | 'compact' | 'playful' | 'technical' | 'vintage'
export type UiDensity = 'compact' | 'comfortable' | 'spacious'

export type AppearanceSettings = {
	theme: Theme
	fontPair: FontPair
	hueShift: number // 0-360
	density: UiDensity
	followSystem: boolean
	lightTheme: Theme
	darkTheme: Theme
}

const STORAGE_KEY = 'dora-appearance'

const VALID_THEMES: ReadonlySet<Theme> = new Set([
	'dark',
	'light',
	'midnight',
	'forest',
	'bloom',
	'claude',
	'claude-dark',
	'night'
])

const VALID_FONT_PAIRS: ReadonlySet<FontPair> = new Set([
	'system',
	'serif',
	'compact',
	'playful',
	'technical',
	'vintage'
])

const VALID_DENSITIES: ReadonlySet<UiDensity> = new Set(['compact', 'comfortable', 'spacious'])

export const LIGHT_THEMES: ReadonlySet<Theme> = new Set(['light', 'claude'])

export const DEFAULT_SETTINGS: AppearanceSettings = {
	theme: 'dark',
	fontPair: 'system',
	hueShift: 0,
	density: 'comfortable',
	followSystem: false,
	lightTheme: 'light',
	darkTheme: 'dark'
}

export function isSystemDarkMode(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
	return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function resolveEffectiveTheme(settings: AppearanceSettings): Theme {
	if (!settings.followSystem) return settings.theme
	return isSystemDarkMode() ? settings.darkTheme : settings.lightTheme
}

export function sanitizeAppearanceSettings(value: unknown): AppearanceSettings {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return { ...DEFAULT_SETTINGS }
	}
	const record = value as Record<string, unknown>
	const theme = VALID_THEMES.has(record.theme as Theme)
		? (record.theme as Theme)
		: DEFAULT_SETTINGS.theme
	const fontPair = VALID_FONT_PAIRS.has(record.fontPair as FontPair)
		? (record.fontPair as FontPair)
		: DEFAULT_SETTINGS.fontPair
	const hueShift =
		typeof record.hueShift === 'number' && Number.isFinite(record.hueShift)
			? Math.min(360, Math.max(0, Math.round(record.hueShift)))
			: DEFAULT_SETTINGS.hueShift
	const density = VALID_DENSITIES.has(record.density as UiDensity)
		? (record.density as UiDensity)
		: DEFAULT_SETTINGS.density
	const followSystem =
		typeof record.followSystem === 'boolean'
			? record.followSystem
			: DEFAULT_SETTINGS.followSystem
	const lightTheme =
		VALID_THEMES.has(record.lightTheme as Theme) && LIGHT_THEMES.has(record.lightTheme as Theme)
			? (record.lightTheme as Theme)
			: DEFAULT_SETTINGS.lightTheme
	const darkTheme =
		VALID_THEMES.has(record.darkTheme as Theme) && !LIGHT_THEMES.has(record.darkTheme as Theme)
			? (record.darkTheme as Theme)
			: DEFAULT_SETTINGS.darkTheme

	return {
		theme,
		fontPair,
		hueShift,
		density,
		followSystem,
		lightTheme,
		darkTheme
	}
}

export function getAppearanceSettings(): AppearanceSettings {
	try {
		const stored = localStorage.getItem(STORAGE_KEY)
		if (stored) {
			return sanitizeAppearanceSettings(JSON.parse(stored))
		}
	} catch (e) {
		console.warn('Failed to load appearance settings:', e)
	}
	return { ...DEFAULT_SETTINGS }
}

export function saveAppearanceSettings(settings: Partial<AppearanceSettings>): AppearanceSettings {
	const current = getAppearanceSettings()
	const updated = sanitizeAppearanceSettings({ ...current, ...settings })
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
		window.dispatchEvent(new CustomEvent('dora-appearance-change', { detail: updated }))
	} catch (e) {
		console.warn('Failed to save appearance settings:', e)
	}
	return updated
}

export function applyAppearanceToDOM(settings: AppearanceSettings): void {
	const root = document.documentElement
	const effectiveTheme = resolveEffectiveTheme(settings)

	// Theme — add `.dark` alongside every non-light theme so Tailwind `dark:`
	// variants match Midnight, Forest, Bloom, Night, and Claude Dark too.
	root.classList.remove(
		'light',
		'dark',
		'midnight',
		'forest',
		'bloom',
		'claude',
		'claude-dark',
		'night'
	)
	if (!LIGHT_THEMES.has(effectiveTheme)) {
		root.classList.add('dark')
	}
	root.classList.add(effectiveTheme)

	// Font Pair
	root.classList.remove(
		'font-system',
		'font-serif',
		'font-compact',
		'font-playful',
		'font-technical',
		'font-vintage'
	)
	root.classList.add(`font-${settings.fontPair}`)

	// Density
	root.classList.remove('density-compact', 'density-comfortable', 'density-spacious')
	root.classList.add(`density-${settings.density}`)

	// Hue Shift
	root.style.setProperty('--hue-shift', `${settings.hueShift}`)
}

let systemThemeListenerAttached = false

export function initSystemThemeSync(): void {
	if (
		systemThemeListenerAttached ||
		typeof window === 'undefined' ||
		typeof window.matchMedia !== 'function'
	) {
		return
	}
	systemThemeListenerAttached = true
	const media = window.matchMedia('(prefers-color-scheme: dark)')
	const onChange = () => {
		const current = getAppearanceSettings()
		if (current.followSystem) {
			applyAppearanceToDOM(current)
			window.dispatchEvent(new CustomEvent('dora-appearance-change', { detail: current }))
		}
	}
	if (typeof media.addEventListener === 'function') {
		media.addEventListener('change', onChange)
	}
}
