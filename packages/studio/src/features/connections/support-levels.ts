import { getEngineCaps, type SourceCaps } from './source-caps'
import type { DbEngine, SourceMeta } from './source-kinds'

export type SupportLevel = 'core' | 'supported' | 'beta'

export type SupportEngine = DbEngine | 'data-files' | 'redis'

export const SUPPORT_LEVELS: Record<SupportLevel, { label: string; promise: string }> = {
	core: {
		label: 'Core',
		promise:
			'Live-tested against a real server on every pull request that touches database code.'
	},
	supported: {
		label: 'Supported',
		promise: 'Live-tested against a real server every week.'
	},
	beta: {
		label: 'Beta',
		promise: 'Works for everyday use, with known gaps listed per engine.'
	}
}

export const ENGINE_SUPPORT: Record<SupportEngine, { label: string; level: SupportLevel }> = {
	postgres: { label: 'PostgreSQL', level: 'core' },
	sqlite: { label: 'SQLite', level: 'core' },
	libsql: { label: 'libSQL / Turso', level: 'core' },
	mysql: { label: 'MySQL', level: 'core' },
	mariadb: { label: 'MariaDB', level: 'supported' },
	cockroach: { label: 'CockroachDB', level: 'supported' },
	duckdb: { label: 'DuckDB', level: 'supported' },
	'data-files': { label: 'Data files', level: 'supported' },
	redis: { label: 'Redis / Valkey', level: 'supported' },
	mssql: { label: 'SQL Server', level: 'beta' },
	d1: { label: 'Cloudflare D1', level: 'beta' },
	posthog: { label: 'PostHog', level: 'beta' }
}

const GAP_LABELS = {
	canEditRows: 'Read-only, no row editing',
	canImportFile: 'No CSV, JSON or Parquet import',
	supportsLiveMonitor: 'No live monitoring',
	canReadBlobs: 'No binary (blob) cell downloads',
	canDump: 'No dump to file or backup'
} as const satisfies Partial<Record<keyof SourceCaps, string>>

/**
 * @name getCapabilityGaps
 * @description Lists the known gaps of a source, one line per capability flag that is off.
 * @example
 * const gaps = getCapabilityGaps(getEngineCaps('d1'))
 */
export function getCapabilityGaps(caps: SourceCaps): string[] {
	const gaps: string[] = []
	for (const [flag, label] of Object.entries(GAP_LABELS)) {
		if (!caps[flag as keyof typeof GAP_LABELS]) gaps.push(label)
	}
	return gaps
}

/**
 * @name getEngineGaps
 * @description Known gaps for an engine, derived from its capability flags.
 * @example
 * const gaps = getEngineGaps('mssql')
 */
export function getEngineGaps(engine: SupportEngine): string[] {
	if (engine === 'data-files' || engine === 'redis') return []
	return getCapabilityGaps(getEngineCaps(engine))
}

export function getSupportLevel(engine: SupportEngine): SupportLevel {
	return ENGINE_SUPPORT[engine].level
}

export function resolveSupportEngine(meta: SourceMeta): SupportEngine {
	return meta.isDataFileSession ? 'data-files' : meta.engine
}
