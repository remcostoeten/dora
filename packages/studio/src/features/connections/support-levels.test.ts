import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getEngineCaps, listEngines } from './source-caps'
import {
	ENGINE_SUPPORT,
	SUPPORT_LEVELS,
	getCapabilityGaps,
	getEngineGaps,
	getSupportLevel,
	type SupportEngine
} from './support-levels'

describe('engine support levels', () => {
	it('gives every engine a support level', () => {
		const engines: SupportEngine[] = [...listEngines(), 'data-files', 'redis']
		for (const engine of engines) {
			expect(Object.keys(SUPPORT_LEVELS)).toContain(getSupportLevel(engine))
		}
		expect(Object.keys(ENGINE_SUPPORT).sort()).toEqual([...engines].sort())
	})

	it('marks SQL Server, Cloudflare D1 and PostHog as beta', () => {
		const beta = Object.entries(ENGINE_SUPPORT)
			.filter(([, entry]) => entry.level === 'beta')
			.map(([engine]) => engine)
			.sort()
		expect(beta).toEqual(['d1', 'mssql', 'posthog'])
	})

	it('lists at least one gap for every beta engine', () => {
		for (const [engine, entry] of Object.entries(ENGINE_SUPPORT)) {
			if (entry.level !== 'beta') continue
			expect(getEngineGaps(engine as SupportEngine).length).toBeGreaterThan(0)
		}
	})
})

describe('capability gaps', () => {
	it('derives engine gaps from the capability flags', () => {
		for (const engine of listEngines()) {
			expect(getEngineGaps(engine)).toEqual(getCapabilityGaps(getEngineCaps(engine)))
		}
	})

	it('adds and removes a gap when a flag flips', () => {
		const caps = getEngineCaps('postgres')
		expect(getCapabilityGaps(caps)).toEqual([])

		const withoutMonitor = getCapabilityGaps({ ...caps, supportsLiveMonitor: false })
		expect(withoutMonitor).toEqual(['No live monitoring'])

		const d1 = getEngineCaps('d1')
		expect(getCapabilityGaps({ ...d1, supportsLiveMonitor: true })).not.toContain(
			'No live monitoring'
		)
	})

	it('reports the live monitor and blob gaps the backend returns NotImplemented for', () => {
		expect(getEngineGaps('mssql')).toContain('No live monitoring')
		expect(getEngineGaps('d1')).toEqual(
			expect.arrayContaining(['No live monitoring', 'No binary (blob) cell downloads'])
		)
		expect(getEngineGaps('posthog')).toEqual(
			expect.arrayContaining(['No live monitoring', 'Read-only, no row editing'])
		)
	})

	it('reports the dump gap for engines whose backend cannot dump', () => {
		for (const engine of ['mssql', 'd1', 'posthog'] as const) {
			expect(getEngineGaps(engine)).toContain('No dump to file or backup')
		}
		expect(getEngineGaps('postgres')).not.toContain('No dump to file or backup')
	})
})

describe('documented support levels', () => {
	const files = ['README.md', 'docs/connect/index.mdx']

	for (const file of files) {
		it(`match the app in ${file}`, () => {
			const text = readFileSync(resolve(__dirname, '../../../../..', file), 'utf8')
			for (const [engine, entry] of Object.entries(ENGINE_SUPPORT)) {
				const gaps =
					entry.level === 'beta' ? getEngineGaps(engine as SupportEngine).join('; ') : ''
				const row = `| ${entry.label} | ${SUPPORT_LEVELS[entry.level].label} | ${gaps} |`
				expect(text).toContain(row.replace('|  |', '| |'))
			}
		})
	}
})
