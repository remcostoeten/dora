import { hydrateWorkspaceFromBootstrap, initTableSnapshotPersistence } from './core/workspace-store'
import { dropCostlyEditorFocusRule } from './core/editor-host/focus-rule'
import {
	applyAppearanceToDOM,
	getAppearanceSettings,
	initSystemThemeSync
} from './shared/lib/appearance-store'
import { loadFontPair } from './shared/lib/font-loader'
import { purgeLegacyDemoStore } from './shared/lib/legacy-storage'

/**
 * @name prepareStudio
 * @description Runs everything a host has to finish before it first renders
 * `StudioApp`: applies the saved appearance, kicks off font loading without
 * blocking first paint, and fills the workspace store, so desktop and web paint
 * the same first frame.
 *
 * @example
 * await prepareStudio()
 * createRoot(element).render(<StudioApp analyticsConfig={config} />)
 */
export async function prepareStudio(): Promise<void> {
	purgeLegacyDemoStore()
	dropCostlyEditorFocusRule()

	const settings = getAppearanceSettings()
	applyAppearanceToDOM(settings)
	initSystemThemeSync()

	if (settings.fontPair !== 'system') {
		void loadFontPair(settings.fontPair).catch((error) => {
			console.warn('Failed to load the selected font pair:', error)
		})
	}

	await hydrateWorkspaceFromBootstrap()

	initTableSnapshotPersistence()
}
