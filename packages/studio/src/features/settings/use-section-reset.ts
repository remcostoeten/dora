import { DEFAULT_SETTINGS, useSettings, type SettingsState } from '@studio/core/settings'
import { useShortcutStore } from '@studio/core/shortcuts'
import { useUiZoom } from '@studio/shared/hooks/use-ui-zoom'
import {
	DEFAULT_SETTINGS as DEFAULT_APPEARANCE,
	type AppearanceSettings
} from '@studio/shared/lib/appearance-store'
import { loadFontPair } from '@studio/shared/lib/font-loader'
import { noop } from '@studio/shared/utils/noop'
import type { SettingsSectionId } from './sections'
import { useAnalyticsSharing } from './use-analytics-sharing'
import { useAppearanceSettings } from './use-appearance'

type SectionReset = {
	changed: number
	reset: () => void
}

type SettingKey = keyof SettingsState

const SECTION_SETTING_KEYS: Partial<Record<SettingsSectionId, SettingKey[]>> = {
	general: ['showToasts', 'reduceMotion', 'hideAi'],
	appearance: ['windowControlsStyle', 'windowControlsPosition'],
	editor: [
		'editorFontSize',
		'editorTheme',
		'editorTabSize',
		'editorWordWrap',
		'editorLineNumbers',
		'editorMinimap',
		'editorFontLigatures',
		'enableVimMode'
	],
	'data-grid': [
		'selectionBarStyle',
		'gridDefaultPageSize',
		'gridDefaultDryEditMode',
		'gridDateFormat'
	],
	connections: ['startupConnectionMode', 'restoreTabsOnLaunch', 'confirmBeforeDelete'],
	privacy: ['privacyMaskData', 'persistTableSnapshots']
}

const APPEARANCE_KEYS: (keyof AppearanceSettings)[] = [
	'theme',
	'fontPair',
	'hueShift',
	'density',
	'followSystem',
	'lightTheme',
	'darkTheme'
]

const DEFAULT_ZOOM = 1

/**
 * @name useSectionReset
 * @description Counts the settings in a section that differ from their defaults and returns
 * a reset that restores all of them. Sections without resettable settings return null.
 *
 * @example
 * const reset = useSectionReset('editor')
 * if (reset && reset.changed > 0) reset.reset()
 */
export function useSectionReset(section: SettingsSectionId): SectionReset | null {
	const { settings, updateSettings } = useSettings()
	const { settings: appearance, update: updateAppearance } = useAppearanceSettings()
	const { zoom, setZoom } = useUiZoom()
	const { overrides, resetAll } = useShortcutStore()
	const { sharing, setSharing } = useAnalyticsSharing()

	const keys = SECTION_SETTING_KEYS[section] ?? []
	const changedKeys = keys.filter((key) => settings[key] !== DEFAULT_SETTINGS[key])

	function resetSettings() {
		if (changedKeys.length === 0) return
		const patch: Partial<SettingsState> = {}
		for (const key of changedKeys) Object.assign(patch, { [key]: DEFAULT_SETTINGS[key] })
		if (patch.startupConnectionMode) patch.restoreLastConnection = true
		updateSettings(patch)
	}

	switch (section) {
		case 'appearance': {
			const appearanceChanged = APPEARANCE_KEYS.filter(
				(key) => appearance[key] !== DEFAULT_APPEARANCE[key]
			).length
			const zoomChanged = zoom === DEFAULT_ZOOM ? 0 : 1
			return {
				changed: changedKeys.length + appearanceChanged + zoomChanged,
				reset: () => {
					resetSettings()
					if (zoomChanged) setZoom(DEFAULT_ZOOM)
					if (appearanceChanged) {
						void loadFontPair(DEFAULT_APPEARANCE.fontPair)
							.catch(noop)
							.finally(() => updateAppearance(DEFAULT_APPEARANCE))
					}
				}
			}
		}
		case 'keybindings':
			return { changed: Object.keys(overrides).length, reset: resetAll }
		case 'privacy':
			return {
				changed: changedKeys.length + (sharing ? 0 : 1),
				reset: () => {
					resetSettings()
					if (!sharing) setSharing(true)
				}
			}
		default:
			if (keys.length === 0) return null
			return { changed: changedKeys.length, reset: resetSettings }
	}
}
