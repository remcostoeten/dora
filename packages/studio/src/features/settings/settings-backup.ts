import { sanitizeSettings, type SettingsState } from '@studio/core/settings/settings-store'
import { APP_SHORTCUTS, type ShortcutName } from '@studio/core/shortcuts'
import {
	sanitizeAppearanceSettings,
	type AppearanceSettings
} from '@studio/shared/lib/appearance-store'

export type SettingsBackupBundle = {
	schemaVersion: 1
	exportedAt: string
	uiSettings: Omit<SettingsState, 'lastConnectionId' | 'lastTableId' | 'lastRowPK'>
	appearance: AppearanceSettings
	shortcuts: Partial<Record<ShortcutName, string | string[]>>
}

export type ParsedSettingsBackup = {
	uiSettings?: Partial<SettingsState>
	appearance?: AppearanceSettings
	shortcuts?: Partial<Record<ShortcutName, string | string[]>>
}

export type ParseSettingsBackupResult =
	| { ok: true; data: ParsedSettingsBackup }
	| { ok: false; error: string }

/**
 * Builds a portable, credential-free JSON backup of user settings, appearance,
 * and keyboard shortcut overrides. Ephemeral session pointers and API keys are
 * intentionally excluded.
 */
export function buildSettingsBackup(
	settings: SettingsState,
	appearance: AppearanceSettings,
	shortcuts: Partial<Record<ShortcutName, string | string[]>>
): SettingsBackupBundle {
	const {
		lastConnectionId: _conn,
		lastTableId: _table,
		lastRowPK: _row,
		...portableUiSettings
	} = sanitizeSettings(settings)

	return {
		schemaVersion: 1,
		exportedAt: new Date().toISOString(),
		uiSettings: portableUiSettings,
		appearance: sanitizeAppearanceSettings(appearance),
		shortcuts: sanitizeShortcutOverrides(shortcuts)
	}
}

function sanitizeShortcutOverrides(
	value: unknown
): Partial<Record<ShortcutName, string | string[]>> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
	const clean: Partial<Record<ShortcutName, string | string[]>> = {}
	for (const [key, entry] of Object.entries(value)) {
		if (!(key in APP_SHORTCUTS)) continue
		if (typeof entry === 'string' && entry.trim().length > 0) {
			clean[key as ShortcutName] = entry.trim()
		} else if (
			Array.isArray(entry) &&
			entry.length > 0 &&
			entry.every((item) => typeof item === 'string' && item.trim().length > 0)
		) {
			clean[key as ShortcutName] = entry.map((item) => item.trim())
		}
	}
	return clean
}

export function parseSettingsBackup(rawJson: string): ParseSettingsBackupResult {
	let parsed: unknown
	try {
		parsed = JSON.parse(rawJson)
	} catch {
		return { ok: false, error: 'The selected file is not valid JSON.' }
	}

	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		return { ok: false, error: 'Settings backup must be a JSON object.' }
	}

	const record = parsed as Record<string, unknown>
	const result: ParsedSettingsBackup = {}
	let recognized = false

	if (typeof record.uiSettings === 'object' && record.uiSettings !== null) {
		const sanitized = sanitizeSettings(record.uiSettings)
		const {
			lastConnectionId: _conn,
			lastTableId: _table,
			lastRowPK: _row,
			...portable
		} = sanitized
		result.uiSettings = portable
		recognized = true
	}

	if (typeof record.appearance === 'object' && record.appearance !== null) {
		result.appearance = sanitizeAppearanceSettings(record.appearance)
		recognized = true
	}

	if (typeof record.shortcuts === 'object' && record.shortcuts !== null) {
		result.shortcuts = sanitizeShortcutOverrides(record.shortcuts)
		recognized = true
	}

	if (!recognized) {
		return {
			ok: false,
			error: 'No Dora settings fields (uiSettings, appearance, shortcuts) were found in this file.'
		}
	}

	return { ok: true, data: result }
}

export function measureStorageKeyBytes(key: string): number {
	if (typeof window === 'undefined') return 0
	try {
		const raw = window.localStorage.getItem(key)
		if (!raw) return 0
		return new Blob([raw]).size
	} catch {
		return 0
	}
}

export function formatStorageBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
	const units = ['B', 'KB', 'MB', 'GB']
	let value = bytes
	let unitIndex = 0
	while (value >= 1024 && unitIndex < units.length - 1) {
		value /= 1024
		unitIndex += 1
	}
	const precision = value >= 10 || unitIndex === 0 ? 0 : 1
	return `${value.toFixed(precision)} ${units[unitIndex]}`
}
