import { sanitizeSettings, type SettingsState } from '@studio/core/settings'
import { writeUrlParams } from '@studio/core/url-state/url-params'
import {
	clearTableSnapshots,
	readWorkspace,
	replaceTabsSlice,
	setConnections
} from '@studio/core/workspace-store'
import { commands } from '@studio/lib/bindings'

type Options = {
	updateSettings: (settings: SettingsState) => void
	reload: () => void
}

async function readStoredSettings(): Promise<SettingsState | null> {
	const result = await commands.getSetting('ui_settings')
	if (result.status !== 'ok') return null
	return sanitizeSettings(result.data ? JSON.parse(result.data) : null)
}

/**
 * @name reopenWorkspace
 * @description Starts over on the active storage after it was switched or
 * reset. Adopts that storage's settings first, because the settings store
 * writes its copy back when the page unloads, then drops every tab, snapshot
 * and live session of the old storage and reloads.
 *
 * @example
 * await reopenWorkspace({ updateSettings, reload: () => window.location.reload() })
 */
export async function reopenWorkspace({ updateSettings, reload }: Options): Promise<void> {
	const { openConnectionIds } = readWorkspace().tabs
	const [settings] = await Promise.allSettled([readStoredSettings()])
	if (settings.status === 'fulfilled' && settings.value) updateSettings(settings.value)

	replaceTabsSlice({
		tabs: [],
		activeConnectionId: '',
		openConnectionIds: [],
		activeTabByConnection: {}
	})
	setConnections([])
	clearTableSnapshots()
	writeUrlParams({ connection: null, table: null })

	await Promise.allSettled(openConnectionIds.map((id) => commands.disconnectFromDatabase(id)))
	await Promise.allSettled([commands.initializeConnections()])
	reload()
}
