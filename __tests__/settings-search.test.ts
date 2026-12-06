import { describe, expect, it } from 'vitest'
import { searchSettings } from '@studio/features/settings/search'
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

	it('matches individual settings', () => {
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
	})

	it('lists every section in exactly one nav group', () => {
		const grouped = SETTINGS_GROUPS.flatMap((group) => group.items)
		expect(new Set(grouped).size).toBe(grouped.length)
		expect([...grouped].sort()).toEqual(Object.keys(SETTINGS_SECTIONS).sort())
	})
})
