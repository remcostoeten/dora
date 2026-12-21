import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { cn } from '@studio/shared/utils/cn'

const STUDIO_SRC = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../../packages/studio/src'
)

const ARBITRARY_TEXT_SIZE = /\btext-\[(?:length:)?[\d.]+(?:px|rem|em)\]/g
const RAW_CSS_FONT_SIZE = /\bfont(?:-size)?:\s*(?:\d{3}\s+)?[\d.]+(?:px|rem|em)\b/g
const HEX_COLOR = /#[\da-f]{3,8}\b/gi
const STATUS_PALETTE_CLASS =
	/\b(?:text|bg|border|ring|fill|stroke|from|via|to|divide|outline|decoration|shadow)(?:-[lrtbxy])?-(?:red|rose|orange|amber|yellow|lime|green|emerald|teal|sky|blue)-\d{2,3}\b/g

type PaletteUse = {
	file: string
	reason: string
	uses: number
}

const PALETTE_ALLOW_LIST: PaletteUse[] = [
	{ file: 'features/kv-studio/kv-studio.tsx', reason: 'Redis type badges', uses: 16 },
	{
		file: 'features/prisma-runner/components/prisma-schema-dialog.tsx',
		reason: 'syntax highlighting',
		uses: 4
	},
	{
		file: 'features/prisma-runner/components/schema-viewer.tsx',
		reason: 'primary and foreign key icons',
		uses: 2
	},
	{
		file: 'features/sidebar/components/sidebar-bottom-panel.tsx',
		reason: 'primary, foreign and unique key markers',
		uses: 6
	},
	{
		file: 'features/database-studio/components/cells/ip-cell.tsx',
		reason: 'data type badge',
		uses: 4
	},
	{
		file: 'features/database-studio/components/data-grid/cell-value.tsx',
		reason: 'boolean value',
		uses: 1
	},
	{
		file: 'features/database-studio/components/data-grid/grid-body.tsx',
		reason: 'staged edit marker',
		uses: 2
	},
	{
		file: 'features/database-studio/components/studio-toolbar.tsx',
		reason: 'seed data icon',
		uses: 1
	},
	{
		file: 'features/sql-console/components/query-plan-panel.tsx',
		reason: 'query cost scale',
		uses: 8
	},
	{
		file: 'features/connections/components/connection-dialog/fields.tsx',
		reason: 'switch that is on',
		uses: 1
	},
	{
		file: 'features/integrations/_shared/mock-connect-flow.tsx',
		reason: 'provider brand and selection',
		uses: 13
	},
	{
		file: 'features/integrations/cloudflare/cloudflare-connect-flow.tsx',
		reason: 'selection',
		uses: 3
	},
	{ file: 'features/integrations/neon/neon-connect-flow.tsx', reason: 'selection', uses: 15 },
	{
		file: 'features/integrations/planetscale/planetscale-connect-flow.tsx',
		reason: 'selection',
		uses: 3
	},
	{
		file: 'features/integrations/supabase/supabase-connect-flow.tsx',
		reason: 'selection',
		uses: 5
	},
	{ file: 'features/integrations/turso/turso-connect-flow.tsx', reason: 'selection', uses: 3 },
	{ file: 'features/integrations/vercel/vercel-connect-flow.tsx', reason: 'selection', uses: 3 },
	{ file: 'features/integrations/xata/xata-connect-flow.tsx', reason: 'selection', uses: 3 }
]

const FEATURE_STYLES = [
	'features/docker-manager/docker-view.css',
	'features/orm-cockpit/orm-cockpit.css',
	'features/settings/settings.css'
]

function readSource(file: string): string {
	return fs.readFileSync(path.join(STUDIO_SRC, file), 'utf8')
}

function listSources(extension: RegExp): string[] {
	return fs
		.readdirSync(STUDIO_SRC, { recursive: true, encoding: 'utf8' })
		.map((file) => file.split(path.sep).join('/'))
		.filter((file) => extension.test(file) && !/\.test\.tsx?$/.test(file))
}

function findMatches(files: string[], pattern: RegExp): string[] {
	return files.flatMap((file) =>
		(readSource(file).match(pattern) ?? []).map((match) => `${file}: ${match}`)
	)
}

describe('studio type scale and status colors', () => {
	it('uses the named text sizes in components and stylesheets', () => {
		expect(findMatches(listSources(/\.tsx?$/), ARBITRARY_TEXT_SIZE)).toEqual([])
		expect(findMatches(listSources(/\.css$/), RAW_CSS_FONT_SIZE)).toEqual([])
	})

	it('keeps palette colors for meanings other than a status', () => {
		const allowed = new Map(PALETTE_ALLOW_LIST.map((entry) => [entry.file, entry.uses]))
		const violations = listSources(/\.tsx?$/).flatMap((file) => {
			const matches = readSource(file).match(STATUS_PALETTE_CLASS) ?? []
			const limit = allowed.get(file) ?? 0
			return matches.length > limit
				? [`${file}: ${matches.length} uses, ${limit} allowed`]
				: []
		})
		expect(violations).toEqual([])
	})

	it('takes feature stylesheet colors from the theme tokens', () => {
		expect(findMatches(FEATURE_STYLES, HEX_COLOR)).toEqual([])
	})

	it('merges text-2xs as a text size and not as a color', () => {
		expect(cn('text-2xs', 'text-muted-foreground')).toBe('text-2xs text-muted-foreground')
		expect(cn('text-sm', 'text-2xs')).toBe('text-2xs')
	})
})
