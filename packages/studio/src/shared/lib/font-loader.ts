import type * as Monaco from 'monaco-editor'
import type { FontPair } from './appearance-store'

/**
 * Re-measure Monaco glyph widths once web fonts have finished loading.
 *
 * Monaco measures character advance widths when an editor is created. If the
 * configured web font (e.g. JetBrains Mono) is still loading at that moment it
 * measures the fallback font and never corrects itself, leaving glyphs visibly
 * mis-spaced. Calling this after `document.fonts.ready` fixes the spacing.
 */
export function remeasureMonacoFonts(monaco: typeof Monaco): void {
	if (typeof document === 'undefined' || !document.fonts) {
		return
	}
	document.fonts.ready.then(function () {
		monaco.editor.remeasureFonts()
	})
}

type FontConfig = {
	sans: string
	mono: string
	load: () => Promise<unknown>
}

const FONT_CONFIGS: Record<Exclude<FontPair, 'system'>, FontConfig> = {
	serif: {
		sans: 'Merriweather',
		mono: 'Fira Code',
		load: () =>
			Promise.all([
				import('@fontsource/merriweather/latin-400.css'),
				import('@fontsource/merriweather/latin-700.css'),
				import('@fontsource/fira-code/latin-400.css'),
				import('@fontsource/fira-code/latin-500.css')
			])
	},
	compact: {
		sans: 'IBM Plex Sans',
		mono: 'IBM Plex Mono',
		load: () =>
			Promise.all([
				import('@fontsource/ibm-plex-sans/latin-400.css'),
				import('@fontsource/ibm-plex-sans/latin-500.css'),
				import('@fontsource/ibm-plex-sans/latin-600.css'),
				import('@fontsource/ibm-plex-mono/latin-400.css'),
				import('@fontsource/ibm-plex-mono/latin-500.css')
			])
	},
	playful: {
		sans: 'Nunito',
		mono: 'Source Code Pro',
		load: () =>
			Promise.all([
				import('@fontsource/nunito/latin-400.css'),
				import('@fontsource/nunito/latin-600.css'),
				import('@fontsource/nunito/latin-700.css'),
				import('@fontsource/source-code-pro/latin-400.css'),
				import('@fontsource/source-code-pro/latin-500.css')
			])
	},
	technical: {
		sans: 'Roboto',
		mono: 'Roboto Mono',
		load: () =>
			Promise.all([
				import('@fontsource/roboto/latin-400.css'),
				import('@fontsource/roboto/latin-500.css'),
				import('@fontsource/roboto/latin-700.css'),
				import('@fontsource/roboto-mono/latin-400.css'),
				import('@fontsource/roboto-mono/latin-500.css')
			])
	},
	vintage: {
		sans: 'Space Grotesk',
		mono: 'Space Mono',
		load: () =>
			Promise.all([
				import('@fontsource/space-grotesk/latin-400.css'),
				import('@fontsource/space-grotesk/latin-500.css'),
				import('@fontsource/space-grotesk/latin-700.css'),
				import('@fontsource/space-mono/latin-400.css'),
				import('@fontsource/space-mono/latin-700.css')
			])
	}
}

const loadedFonts = new Set<FontPair>(['system'])
const pendingLoads = new Map<FontPair, Promise<void>>()

export async function loadFontPair(fontPair: FontPair): Promise<void> {
	if (fontPair === 'system' || loadedFonts.has(fontPair)) {
		return
	}

	const existing = pendingLoads.get(fontPair)
	if (existing) {
		return existing
	}

	const config = FONT_CONFIGS[fontPair]
	if (!config) {
		console.warn(`Unknown font pair: ${fontPair}`)
		return
	}

	const request = config
		.load()
		.then(function () {
			loadedFonts.add(fontPair)
		})
		.finally(function () {
			pendingLoads.delete(fontPair)
		})

	pendingLoads.set(fontPair, request)
	return request
}

export function getFontFamilies(fontPair: FontPair): { sans: string; mono: string } {
	if (fontPair === 'system') {
		return {
			sans: "'Inter', system-ui, sans-serif",
			mono: "'JetBrains Mono', monospace"
		}
	}
	const config = FONT_CONFIGS[fontPair as Exclude<FontPair, 'system'>]

	if (!config) {
		console.warn(`Unknown font pair: ${fontPair}, falling back to system`)
		return {
			sans: "'Inter', system-ui, sans-serif",
			mono: "'JetBrains Mono', monospace"
		}
	}

	return {
		sans: `'${config.sans}', system-ui, sans-serif`,
		mono: `'${config.mono}', monospace`
	}
}
