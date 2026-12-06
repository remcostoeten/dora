import { describe, expect, it } from 'vitest'
import { resolveAutoEditorTheme, resolveEditorTheme } from '@studio/core/settings/editor-themes'
import { DEFAULT_SETTINGS, sanitizeSettings } from '@studio/core/settings/settings-store'
import {
	buildSettingsBackup,
	formatStorageBytes,
	parseSettingsBackup
} from '@studio/features/settings/settings-backup'
import { eventToShortcutToken } from '@studio/features/sidebar/components/shortcut-recorder'
import {
	DEFAULT_SETTINGS as DEFAULT_APPEARANCE,
	sanitizeAppearanceSettings
} from '@studio/shared/lib/appearance-store'

describe('sanitizeSettings', () => {
	it('falls back to defaults for invalid persisted values', () => {
		const settings = sanitizeSettings({
			confirmBeforeDelete: 'yes',
			editorFontSize: 999,
			editorTheme: 'unknown-theme',
			editorTabSize: 8,
			editorWordWrap: 'always',
			editorLineNumbers: 1,
			editorMinimap: 'yes',
			editorFontLigatures: null,
			enableVimMode: 'true',
			gridDefaultPageSize: 9999,
			gridDefaultDryEditMode: 'on',
			gridDateFormat: 'rfc2822',
			reduceMotion: 'yes',
			restoreLastConnection: false,
			startupConnectionMode: 'sideways',
			lastConnectionId: 123,
			lastTableId: '',
			lastRowPK: { bad: true },
			selectionBarStyle: 'popup',
			showToasts: 'no'
		})

		expect(settings).toEqual({
			...DEFAULT_SETTINGS,
			editorFontSize: 24,
			restoreLastConnection: false,
			startupConnectionMode: 'empty'
		})
	})

	it('keeps valid persisted values including editor, grid, and motion preferences', () => {
		const settings = sanitizeSettings({
			confirmBeforeDelete: false,
			editorFontSize: 15.6,
			editorTheme: 'github-dark',
			editorTabSize: 4,
			editorWordWrap: true,
			editorLineNumbers: false,
			editorMinimap: true,
			editorFontLigatures: false,
			enableVimMode: true,
			gridDefaultPageSize: 100,
			gridDefaultDryEditMode: true,
			gridDateFormat: 'relative',
			reduceMotion: true,
			startupConnectionMode: 'auto',
			lastConnectionId: 'conn-1',
			lastTableId: 'public.users',
			lastRowPK: 42,
			selectionBarStyle: 'static',
			showToasts: false
		})

		expect(settings.confirmBeforeDelete).toBe(false)
		expect(settings.editorFontSize).toBe(16)
		expect(settings.editorTheme).toBe('github-dark')
		expect(settings.editorTabSize).toBe(4)
		expect(settings.editorWordWrap).toBe(true)
		expect(settings.editorLineNumbers).toBe(false)
		expect(settings.editorMinimap).toBe(true)
		expect(settings.editorFontLigatures).toBe(false)
		expect(settings.enableVimMode).toBe(true)
		expect(settings.gridDefaultPageSize).toBe(100)
		expect(settings.gridDefaultDryEditMode).toBe(true)
		expect(settings.gridDateFormat).toBe('relative')
		expect(settings.reduceMotion).toBe(true)
		expect(settings.restoreLastConnection).toBe(true)
		expect(settings.lastConnectionId).toBe('conn-1')
		expect(settings.lastTableId).toBe('public.users')
		expect(settings.lastRowPK).toBe(42)
		expect(settings.selectionBarStyle).toBe('static')
		expect(settings.showToasts).toBe(false)
	})
})

describe('resolveAutoEditorTheme & resolveEditorTheme', () => {
	it('maps every app theme consistently to a Monaco theme', () => {
		expect(resolveAutoEditorTheme('light')).toBe('vs')
		expect(resolveAutoEditorTheme('claude')).toBe('vs')
		expect(resolveAutoEditorTheme('dark')).toBe('vs-dark')
		expect(resolveAutoEditorTheme('claude-dark')).toBe('vs-dark')
		expect(resolveAutoEditorTheme('midnight')).toBe('dracula')
		expect(resolveAutoEditorTheme('bloom')).toBe('dracula')
		expect(resolveAutoEditorTheme('forest')).toBe('nord')
		expect(resolveAutoEditorTheme('night')).toBe('vs-dark')
	})

	it('respects explicit syntax themes over auto resolution', () => {
		expect(resolveEditorTheme('auto', 'bloom')).toBe('dracula')
		expect(resolveEditorTheme('github-light', 'dark')).toBe('github-light')
	})
})

describe('settings backup export/import', () => {
	it('exports portable settings without session pointers and round-trips cleanly', () => {
		const settings = sanitizeSettings({
			...DEFAULT_SETTINGS,
			editorTabSize: 4,
			gridDefaultPageSize: 250,
			lastConnectionId: 'secret-conn',
			lastTableId: 'users',
			lastRowPK: 99
		})
		const appearance = sanitizeAppearanceSettings({
			...DEFAULT_APPEARANCE,
			theme: 'midnight',
			density: 'compact',
			followSystem: true,
			lightTheme: 'claude',
			darkTheme: 'night'
		})

		const bundle = buildSettingsBackup(settings, appearance, {
			toggleSidebar: 'mod+shift+b'
		})

		expect('lastConnectionId' in bundle.uiSettings).toBe(false)
		expect('lastTableId' in bundle.uiSettings).toBe(false)
		expect('lastRowPK' in bundle.uiSettings).toBe(false)

		const parsed = parseSettingsBackup(JSON.stringify(bundle))
		expect(parsed.ok).toBe(true)
		if (parsed.ok) {
			expect(parsed.data.uiSettings?.editorTabSize).toBe(4)
			expect(parsed.data.uiSettings?.gridDefaultPageSize).toBe(250)
			expect(parsed.data.appearance?.density).toBe('compact')
			expect(parsed.data.appearance?.followSystem).toBe(true)
			expect(parsed.data.shortcuts?.toggleSidebar).toBe('mod+shift+b')
		}
	})

	it('rejects malformed or unrecognized JSON backups', () => {
		expect(parseSettingsBackup('{not-json').ok).toBe(false)
		expect(parseSettingsBackup('[]').ok).toBe(false)
		expect(parseSettingsBackup('{"unrelated":true}').ok).toBe(false)
	})

	it('formats storage sizes legibly', () => {
		expect(formatStorageBytes(0)).toBe('0 B')
		expect(formatStorageBytes(512)).toBe('512 B')
		expect(formatStorageBytes(1536)).toBe('1.5 KB')
		expect(formatStorageBytes(2 * 1024 * 1024)).toBe('2.0 MB')
	})
})

describe('eventToShortcutToken', () => {
	it('maps Command to mod on macOS and Control to mod on Linux/Windows', () => {
		const macCmdK = {
			key: 'k',
			metaKey: true,
			ctrlKey: false,
			altKey: false,
			shiftKey: false
		} as KeyboardEvent
		expect(eventToShortcutToken(macCmdK, true)).toBe('mod+k')

		const linuxCtrlK = {
			key: 'k',
			metaKey: false,
			ctrlKey: true,
			altKey: false,
			shiftKey: false
		} as KeyboardEvent
		expect(eventToShortcutToken(linuxCtrlK, false)).toBe('mod+k')

		const macCtrlK = {
			key: 'k',
			metaKey: false,
			ctrlKey: true,
			altKey: false,
			shiftKey: false
		} as KeyboardEvent
		expect(eventToShortcutToken(macCtrlK, true)).toBe('ctrl+k')
	})

	it('ignores bare modifier keys', () => {
		const bareMeta = {
			key: 'Meta',
			metaKey: true,
			ctrlKey: false,
			altKey: false,
			shiftKey: false
		} as KeyboardEvent
		expect(eventToShortcutToken(bareMeta, true)).toBeNull()
	})
})
