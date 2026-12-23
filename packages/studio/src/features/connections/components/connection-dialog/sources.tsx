import {
	Neon as NeonIcon,
	Planetscale as PlanetscaleIcon,
	Supabase as SupabaseIcon,
	Turso as TursoIcon,
	Vercel as VercelIcon,
	Xata as XataIcon
} from '@studio/components/provider.icons'
import { DATABASE_META } from '../database-icons'
import type { SupportEngine } from '../../support-levels'
import { EngineMark, type MarkedEngine } from './engine-mark'
import type { IntegrationKey, SourceId, SourceKind } from './model'
import { ProviderMotionIcon } from './provider-motion/provider-motion-icon'

export type GroupId = 'server' | 'local' | 'cloud'

export type ListedSourceId = SourceId | 'files'

export type Source = {
	id: ListedSourceId
	name: string
	blurb: string
	group: GroupId
	kind: SourceKind | 'files'
	haystack: string
	icon: React.ReactNode
	support: SupportEngine
}

export const GROUPS: readonly { id: GroupId; label: string }[] = [
	{ id: 'server', label: 'Databases' },
	{ id: 'local', label: 'Local files' },
	{ id: 'cloud', label: 'Cloud providers' }
]

const INTEGRATIONS: readonly IntegrationKey[] = [
	'supabase',
	'turso',
	'neon',
	'cloudflare',
	'xata',
	'planetscale',
	'vercel',
	'posthog'
]

const ICON_CLASS = 'size-[18px]'

function engine(
	id: MarkedEngine | 'cockroach' | 'libsql',
	group: GroupId,
	kind: SourceKind,
	keywords: string
): Source {
	const meta = DATABASE_META[id]
	return {
		id,
		name: meta.name,
		blurb: meta.description,
		group,
		kind,
		haystack: `${meta.name} ${meta.description} ${keywords}`.toLowerCase(),
		icon:
			id === 'cockroach' || id === 'libsql' ? (
				<ProviderMotionIcon name={id} className={ICON_CLASS} />
			) : (
				<EngineMark engine={id} className={ICON_CLASS} />
			),
		support: id
	}
}

function provider(
	id: IntegrationKey,
	support: SupportEngine,
	name: string,
	blurb: string,
	keywords: string,
	icon: React.ReactNode
): Source {
	return {
		id,
		name,
		blurb,
		group: 'cloud',
		kind: 'provider',
		haystack: `${name} ${blurb} ${keywords}`.toLowerCase(),
		icon,
		support
	}
}

export const SOURCES: readonly Source[] = [
	engine('postgres', 'server', 'server', 'pg psql timescale'),
	engine('mysql', 'server', 'server', 'tidb'),
	engine('cockroach', 'server', 'server', 'crdb'),
	engine('mariadb', 'server', 'server', 'maria'),
	engine('mssql', 'server', 'server', 'sql server mssql tsql azure'),
	engine('libsql', 'server', 'libsql', 'sqld turso edge'),
	engine('sqlite', 'local', 'file', 'db file local'),
	engine('duckdb', 'local', 'file', 'analytics olap'),
	{
		id: 'files',
		name: 'Data files',
		blurb: 'CSV, Parquet, JSON, read-only',
		group: 'local',
		kind: 'files',
		haystack: 'data files csv, parquet, json, read-only ndjson spreadsheet',
		icon: <ProviderMotionIcon name='files' className={ICON_CLASS} />,
		support: 'data-files'
	},
	provider(
		'supabase',
		'postgres',
		'Supabase',
		'Connect your account, pick a project',
		'postgres',
		<SupabaseIcon className={ICON_CLASS} />
	),
	provider(
		'neon',
		'postgres',
		'Neon',
		'Add a key, pick a database',
		'postgres serverless',
		<NeonIcon className={ICON_CLASS} />
	),
	provider(
		'turso',
		'libsql',
		'Turso',
		'Add a token, pick a database',
		'libsql sqlite edge',
		<TursoIcon className={ICON_CLASS} />
	),
	provider(
		'planetscale',
		'mysql',
		'PlanetScale',
		'Add a token, pick a branch',
		'mysql vitess',
		<PlanetscaleIcon className={ICON_CLASS} />
	),
	provider(
		'vercel',
		'postgres',
		'Vercel Postgres',
		'Add a token, pick a store',
		'postgres',
		<VercelIcon className={ICON_CLASS} />
	),
	provider(
		'xata',
		'postgres',
		'Xata',
		'Add a key, pick a database',
		'postgres',
		<XataIcon className={ICON_CLASS} />
	),
	provider(
		'cloudflare',
		'd1',
		'Cloudflare D1',
		'Add a token, pick a database',
		'sqlite workers d1',
		<ProviderMotionIcon name='cloudflare' className={ICON_CLASS} />
	),
	provider(
		'posthog',
		'posthog',
		'PostHog',
		'Add an API key, query with HogQL',
		'analytics hogql events',
		<ProviderMotionIcon name='posthog' className={ICON_CLASS} />
	)
]

const SOURCE_BY_ID = new Map<ListedSourceId, Source>(SOURCES.map((source) => [source.id, source]))

const MANAGED_SOURCE: Source = {
	id: 'd1',
	name: 'Managed connection',
	blurb: 'Created from a provider account',
	group: 'cloud',
	kind: 'managed',
	haystack: '',
	icon: <ProviderMotionIcon name='d1' className={ICON_CLASS} />,
	support: 'd1'
}

function managedSupport(id: ListedSourceId): SupportEngine {
	return id === 'files' || isIntegration(id) ? 'd1' : id
}

/**
 * @name getSource
 * @description Looks up a source by id. Ids that are not offered in the picker
 * (D1, data-file DuckDB sessions opened for editing) resolve to a managed
 * source whose only editable field is the name.
 *
 * @example
 * const source = getSource('postgres')
 */
export function getSource(id: ListedSourceId): Source {
	return SOURCE_BY_ID.get(id) ?? { ...MANAGED_SOURCE, id, support: managedSupport(id) }
}

export function isIntegration(id: ListedSourceId): id is IntegrationKey {
	return (INTEGRATIONS as readonly string[]).includes(id)
}

/**
 * @name filterSources
 * @description Returns the sources whose name, description or keywords contain
 * every whitespace separated term of the query, in catalog order.
 *
 * @example
 * filterSources('neon pg') // [Neon]
 */
export function filterSources(sources: readonly Source[], query: string): readonly Source[] {
	const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
	if (terms.length === 0) return sources
	return sources.filter((source) => terms.every((term) => source.haystack.includes(term)))
}
