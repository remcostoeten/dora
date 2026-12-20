import { describe, expect, it } from 'vitest'
import { getFontFamilies, loadFontPair } from '@studio/shared/lib/font-loader'
import type { FontPair } from '@studio/shared/lib/appearance-store'

describe('font-loader', function () {
	it('loads every bundled font pair without injecting external Google Fonts links', async function () {
		const pairs: FontPair[] = ['system', 'serif', 'compact', 'playful', 'technical', 'vintage']

		for (const pair of pairs) {
			await expect(loadFontPair(pair)).resolves.toBeUndefined()
		}

		expect(document.querySelectorAll('link[href*="fonts.googleapis.com"]')).toHaveLength(0)
	})

	it('returns sans and mono font stacks for every font pair', function () {
		expect(getFontFamilies('system')).toEqual({
			sans: "'Inter', system-ui, sans-serif",
			mono: "'JetBrains Mono', monospace"
		})
		expect(getFontFamilies('serif')).toEqual({
			sans: "'Merriweather', system-ui, sans-serif",
			mono: "'Fira Code', monospace"
		})
		expect(getFontFamilies('compact')).toEqual({
			sans: "'IBM Plex Sans', system-ui, sans-serif",
			mono: "'IBM Plex Mono', monospace"
		})
		expect(getFontFamilies('playful')).toEqual({
			sans: "'Nunito', system-ui, sans-serif",
			mono: "'Source Code Pro', monospace"
		})
		expect(getFontFamilies('technical')).toEqual({
			sans: "'Roboto', system-ui, sans-serif",
			mono: "'Roboto Mono', monospace"
		})
		expect(getFontFamilies('vintage')).toEqual({
			sans: "'Space Grotesk', system-ui, sans-serif",
			mono: "'Space Mono', monospace"
		})
	})
})
