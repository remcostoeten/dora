import { describe, expect, it } from 'vitest'
import { APP_SHORTCUTS } from '@studio/core/shortcuts'
import { buildSearchFilter, searchSettings } from '@studio/features/settings/search'
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from '@studio/features/settings/sections'

function sectionIds(query: string) {
	return searchSettings(query)
		.filter((result) => result.kind === 'section')
		.map((result) => result.sectionId)
}

describe('settings search', () => {
	it('returns nothing for an empty query', () => {
		expect(searchSettings('')).toEqual([])
		expect(searchSettings('   ')).toEqual([])
	})

	it('matches sections by title, description and keywords', () => {
		expect(sectionIds('ollama')).toEqual(expect.arrayContaining(['ai-providers', 'ai-models']))
		expect(sectionIds('api key')).toContain('ai-providers')
		expect(sectionIds('keyboard')).toContain('keybindings')
		expect(sectionIds('neon')).toContain('integrations')
	})

	it('matches individual shortcuts', () => {
		expect(searchSettings('reconnect')).toContainEqual(
			expect.objectContaining({ kind: 'shortcut', sectionId: 'keybindings' })
		)
	})

	it('matches individual settings across PR #311 and Settings v2 controls', () => {
		expect(searchSettings('restore tabs')).toContainEqual(
			expect.objectContaining({
				kind: 'setting',
				sectionId: 'connections',
				title: 'Restore tabs on launch'
			})
		)
		expect(searchSettings('zoom')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'appearance-zoom' })
		)
		expect(searchSettings('analytics')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'privacy-analytics' })
		)
		expect(searchSettings('reduce motion')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'general-reduce-motion' })
		)
		expect(searchSettings('follow system')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'appearance-follow-system' })
		)
		expect(searchSettings('density')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'appearance-density' })
		)
		expect(searchSettings('page size')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'data-grid-page-size' })
		)
		expect(searchSettings('dry-edit')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'data-grid-dry-edit' })
		)
		expect(searchSettings('minimap')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'editor-minimap' })
		)
		expect(searchSettings('export json')).toContainEqual(
			expect.objectContaining({ kind: 'setting', focusId: 'maintenance-settings-backup' })
		)
	})

	it('hides window control settings from search on macOS and includes them on other platforms', () => {
		const macResults = searchSettings('window controls', APP_SHORTCUTS, { isMac: true })
		const macFocusIds = macResults.map((result) => result.focusId)
		expect(macFocusIds).not.toContain('appearance-window-controls')
		expect(macFocusIds).not.toContain('appearance-window-controls-position')

		const nonMacResults = searchSettings('window controls', APP_SHORTCUTS, { isMac: false })
		const nonMacFocusIds = nonMacResults.map((result) => result.focusId)
		expect(nonMacFocusIds).toContain('appearance-window-controls')
		expect(nonMacFocusIds).toContain('appearance-window-controls-position')
	})

	it('builds an accurate search filter', () => {
		const filter = buildSearchFilter(searchSettings('vim'))
		expect(filter.sections.has('editor')).toBe(true)
		expect(filter.rows.get('editor')?.has('editor-vim-keybindings')).toBe(true)
		expect(filter.total).toBeGreaterThan(0)
	})

	it('lists every section in exactly one nav group', () => {
		const grouped = SETTINGS_GROUPS.flatMap((group) => group.items)
		expect(new Set(grouped).size).toBe(grouped.length)
		expect([...grouped].sort()).toEqual(Object.keys(SETTINGS_SECTIONS).sort())
	})
})
