import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
	applyAppearanceToDOM,
	DEFAULT_SETTINGS,
	LIGHT_THEMES,
	type Theme
} from './appearance-store'

const ALL_THEMES: Theme[] = [
	'dark',
	'light',
	'midnight',
	'forest',
	'bloom',
	'claude',
	'night',
	'claude-dark'
]

const STATUSES = ['success', 'warning', 'destructive', 'info'] as const

const STATUS_SURFACES = [
	'--background',
	'--editor',
	'--card',
	'--popover',
	'--sidebar-background'
] as const

function parseHslToken(raw: string): [number, number, number] {
	const cleaned = raw.replace(/calc\((\d+)\s*\+\s*var\(--hue-shift\)\)/g, '$1').trim()
	const match = cleaned.match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/)
	if (!match) {
		throw new Error(`Could not parse HSL token: "${raw}"`)
	}
	return [Number(match[1]), Number(match[2]), Number(match[3])]
}

type Rgb = [number, number, number]

function hslToRgb([h, sPct, lPct]: [number, number, number]): Rgb {
	const s = sPct / 100
	const l = lPct / 100
	const c = (1 - Math.abs(2 * l - 1)) * s
	const hp = (((h % 360) + 360) % 360) / 60
	const x = c * (1 - Math.abs((hp % 2) - 1))
	let r1 = 0
	let g1 = 0
	let b1 = 0
	if (hp < 1) {
		r1 = c
		g1 = x
	} else if (hp < 2) {
		r1 = x
		g1 = c
	} else if (hp < 3) {
		g1 = c
		b1 = x
	} else if (hp < 4) {
		g1 = x
		b1 = c
	} else if (hp < 5) {
		r1 = x
		b1 = c
	} else {
		r1 = c
		b1 = x
	}
	const m = l - c / 2
	return [r1 + m, g1 + m, b1 + m]
}

function relativeLuminance([r, g, b]: Rgb): number {
	const lin = (channel: number) =>
		channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function rgbContrast(a: Rgb, b: Rgb): number {
	const la = relativeLuminance(a)
	const lb = relativeLuminance(b)
	const hi = Math.max(la, lb)
	const lo = Math.min(la, lb)
	return (hi + 0.05) / (lo + 0.05)
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
	return rgbContrast(hslToRgb(a), hslToRgb(b))
}

function paintAlphaToken(vars: Record<string, string>, token: string, surface: Rgb): Rgb {
	const match = vars[token].match(/^var\((--[a-z-]+)\) \/ ([\d.]+)$/)
	if (!match) {
		throw new Error(`Could not parse alpha token ${token}: "${vars[token]}"`)
	}
	const alpha = Number(match[2])
	const [r, g, b] = hslToRgb(parseHslToken(vars[match[1]]))
	return [
		r * alpha + surface[0] * (1 - alpha),
		g * alpha + surface[1] * (1 - alpha),
		b * alpha + surface[2] * (1 - alpha)
	]
}

function extractThemeBlocks(css: string): Record<string, Record<string, string>> {
	const selectors: Record<Theme, RegExp> = {
		dark: /:root,\s*\n\.dark\s*\{([\s\S]*?)\n\}/,
		light: /\n\.light\s*\{([\s\S]*?)\n\}/,
		midnight: /\n\.midnight\s*\{([\s\S]*?)\n\}/,
		forest: /\n\.forest\s*\{([\s\S]*?)\n\}/,
		bloom: /\n\.bloom\s*\{([\s\S]*?)\n\}/,
		claude: /\n\.claude\s*\{([\s\S]*?)\n\}/,
		night: /\n\.night\s*\{([\s\S]*?)\n\}/,
		'claude-dark': /\n\.claude-dark\s*\{([\s\S]*?)\n\}/
	}
	const result: Record<string, Record<string, string>> = {}
	for (const theme of ALL_THEMES) {
		const match = css.match(selectors[theme])
		if (!match) {
			throw new Error(`Missing CSS block for theme "${theme}"`)
		}
		const vars: Record<string, string> = {}
		for (const varMatch of match[1].matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) {
			vars[varMatch[1]] = varMatch[2].trim()
		}
		result[theme] = vars
	}
	return result
}

describe('applyAppearanceToDOM', function () {
	afterEach(function () {
		document.documentElement.className = ''
	})

	it('applies the .dark class alongside every dark theme and omits it on light themes', function () {
		for (const theme of ALL_THEMES) {
			applyAppearanceToDOM({ ...DEFAULT_SETTINGS, theme, followSystem: false })
			expect(document.documentElement.classList.contains(theme)).toBe(true)
			expect(document.documentElement.classList.contains('dark')).toBe(
				!LIGHT_THEMES.has(theme)
			)
		}
	})
})

describe('styles.css WCAG contrast invariants', function () {
	const css = readFileSync(resolve(__dirname, '../../styles.css'), 'utf8')
	const blocks = extractThemeBlocks(css)

	it('meets >= 4.5:1 for text/buttons and >= 3.0:1 for input borders across all 8 themes', function () {
		for (const theme of ALL_THEMES) {
			const vars = blocks[theme]
			const surface = parseHslToken(
				LIGHT_THEMES.has(theme) ? vars['--background'] : vars['--popover']
			)
			const background = parseHslToken(vars['--background'])
			const card = parseHslToken(vars['--card'])

			expect(
				contrastRatio(parseHslToken(vars['--foreground']), surface)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(parseHslToken(vars['--muted-foreground']), surface)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(parseHslToken(vars['--subtle-foreground']), surface)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(parseHslToken(vars['--destructive-text']), surface)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(parseHslToken(vars['--warning-text']), surface)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(parseHslToken(vars['--success-text']), surface)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(
					parseHslToken(vars['--primary']),
					parseHslToken(vars['--primary-foreground'])
				)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(
					parseHslToken(vars['--destructive']),
					parseHslToken(vars['--destructive-foreground'])
				)
			).toBeGreaterThanOrEqual(4.5)
			expect(
				contrastRatio(parseHslToken(vars['--input']), background)
			).toBeGreaterThanOrEqual(3)
			expect(contrastRatio(parseHslToken(vars['--input']), card)).toBeGreaterThanOrEqual(3)
		}
	})

	it('keeps status text >= 4.5:1 and status borders >= 3.0:1 on every surface and on the soft fill', function () {
		for (const theme of ALL_THEMES) {
			const vars = { ...blocks.dark, ...blocks[theme] }
			for (const surfaceToken of STATUS_SURFACES) {
				const surface = hslToRgb(parseHslToken(vars[surfaceToken]))
				for (const status of STATUSES) {
					const label = `${theme} ${status} on ${surfaceToken}`
					const text = hslToRgb(parseHslToken(vars[`--${status}-text`]))
					const soft = paintAlphaToken(vars, `--${status}-soft`, surface)
					const border = paintAlphaToken(vars, `--${status}-border`, surface)

					expect(rgbContrast(text, surface), label).toBeGreaterThanOrEqual(4.5)
					expect(rgbContrast(text, soft), label).toBeGreaterThanOrEqual(4.5)
					expect(rgbContrast(border, surface), label).toBeGreaterThanOrEqual(3)
					expect(rgbContrast(border, soft), label).toBeGreaterThanOrEqual(3)
				}
			}
			expect(
				contrastRatio(
					parseHslToken(vars['--success']),
					parseHslToken(vars['--success-foreground'])
				)
			).toBeGreaterThanOrEqual(4.5)
		}
	})
})
