import type { DatabaseType, SslMode } from '../../types'
import {
	PROVIDER_CONFIGS,
	hasPostgresPoolerMode,
	isFlyPublicHost,
	matchProviderPattern,
	parseConnectionUrl,
	sanitizeConnectionUrl
} from '../../utils/providers'
import { classifyDroppedPaths, databaseTypeForExtension } from '../../utils/data-files'
import { isServerEngine, nearestSslMode, type IntegrationKey } from './model'

export type UrlDetection = {
	kind: 'url'
	engine: DatabaseType
	provider: string | null
	account: IntegrationKey | null
	host: string
	port: string
	user: string
	password: string
	database: string
	ssl: boolean
	sslWhy: string
	sslMode: SslMode
	pooler: boolean
	token: string
	typo: { from: string; to: string } | null
	fly: boolean
	raw: string
}

export type Detection =
	| UrlDetection
	| { kind: 'partial'; engine: DatabaseType; raw: string }
	| { kind: 'file'; engine: 'sqlite' | 'duckdb'; path: string }
	| { kind: 'datafile'; path: string }
	| { kind: 'unknown'; scheme: string }
	| { kind: 'badpath'; path: string }

export type ActionableDetection = Exclude<Detection, { kind: 'unknown' | 'badpath' }>

const PATH_LIKE = /^(~|\/|\.{1,2}\/|[a-z]:\\)/i
const FILE_EXTENSION =
	/\.(sqlite[23]?|db3?|s3db|sl3|duckdb|csv|tsv|txt|parquet|pq|json|ndjson|jsonl)$/i
const SCHEME = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i
const SSL_OFF = new Set(['disable', 'disabled', 'false', '0', 'off', 'no'])
const SSL_OPTIONAL = new Set(['allow', 'prefer', 'preferred'])
const SSL_VERIFIED = new Set(['verify-ca', 'verify-full', 'strict'])
const SSL_KEYS = [
	'sslmode',
	'ssl-mode',
	'ssl_mode',
	'ssl',
	'sslaccept',
	'require_ssl',
	'requiressl',
	'usessl',
	'tls'
]
const TRUST_KEY = 'trustservercertificate'
const EXPORT_PREFIX = /^export\s+/i
const JDBC_PREFIX = /^jdbc:(?=[a-z0-9]+:\/\/)/i
// `file:./dev.db` and `sqlite:app.db`, as Prisma and Rails write them.
const FILE_URL = /^(?:file|sqlite3?):(?:\/\/)?([^?]+)/i
// Splits a URL into scheme, user, password and the rest, up to the last `@`.
const CREDENTIALS = /^([a-z][a-z0-9+.-]*:\/\/)([^:@/?#]*):(.*)@([^@]+)$/i
const PLACEHOLDER_PASSWORD = /^(\[.*\]|<.*>|\{.*\}|\*+|•+|your[-_ ]?password)$/i
const WEB_SCHEMES = new Set(['http', 'https', 'ws', 'wss'])
const TURSO_HOST = /\.turso\.(io|tech)$/i
const OTHER_SCHEMES =
	/^(rediss?|valkeys?|mongodb(\+srv)?|amqps?|smtps?|nats|kafka|ftps?|sftp|ssh|git|s3|clickhouse|oracle|cassandra|neo4j(\+s)?|bolt|ldaps?)$/

const SCHEME_ALIASES: Record<string, { scheme: string; engine: DatabaseType }> = {
	pg: { scheme: 'postgresql', engine: 'postgres' },
	pgsql: { scheme: 'postgresql', engine: 'postgres' },
	psql: { scheme: 'postgresql', engine: 'postgres' },
	postgis: { scheme: 'postgresql', engine: 'postgres' },
	cockroach: { scheme: 'postgresql', engine: 'cockroach' },
	cockroachdb: { scheme: 'postgresql', engine: 'cockroach' },
	crdb: { scheme: 'postgresql', engine: 'cockroach' },
	mysql2: { scheme: 'mysql', engine: 'mysql' },
	mysqls: { scheme: 'mysql', engine: 'mysql' },
	mariadb: { scheme: 'mysql', engine: 'mariadb' },
	turso: { scheme: 'libsql', engine: 'libsql' }
}

const ACCOUNT_HOSTS: readonly { host: RegExp; account: IntegrationKey }[] = [
	{ host: /supabase\.(co|com)/, account: 'supabase' },
	{ host: /neon\.tech/, account: 'neon' },
	{ host: /sql\.xata\.sh/, account: 'xata' },
	{ host: /vercel-storage\.com/, account: 'vercel' },
	{ host: /psdb\.cloud|planetscale/, account: 'planetscale' },
	{ host: /turso\.(io|tech)/, account: 'turso' }
]

function decode(value: string): string {
	try {
		return decodeURIComponent(value)
	} catch {
		return value
	}
}

function detectPath(path: string): Detection {
	const { dataFiles, databaseFiles } = classifyDroppedPaths([path])
	if (dataFiles.length > 0) return { kind: 'datafile', path }
	if (databaseFiles.length > 0) {
		const engine = databaseTypeForExtension(path) === 'duckdb' ? 'duckdb' : 'sqlite'
		return { kind: 'file', engine, path }
	}
	return { kind: 'badpath', path }
}

type SslReading = Pick<UrlDetection, 'ssl' | 'sslWhy' | 'sslMode'>

function sslModeOf(value: string): SslMode {
	const mode = value.toLowerCase()
	if (SSL_OFF.has(mode)) return 'disable'
	if (SSL_OPTIONAL.has(mode)) return 'prefer'
	return SSL_VERIFIED.has(mode) ? 'verify-full' : 'require'
}

function sslModeFor(engine: DatabaseType, mode: SslMode, isExplicit: boolean): SslMode {
	if (!isServerEngine(engine)) return mode
	const isMySql = engine === 'mysql' || engine === 'mariadb'
	return nearestSslMode(engine, isMySql && isExplicit && mode === 'prefer' ? 'require' : mode)
}

function sslFrom(
	engine: DatabaseType,
	params: URLSearchParams,
	requiredBy: string | null
): SslReading {
	const entries = [...params]
	const found = SSL_KEYS.map((name) => entries.find(([key]) => key.toLowerCase() === name)).find(
		(entry) => entry !== undefined
	)
	const read = found ? sslModeOf(found[1]) : requiredBy ? 'require' : 'prefer'
	return {
		ssl: found ? read !== 'disable' : requiredBy !== null,
		sslWhy: found
			? `from ${found[0]}=${found[1]}`
			: requiredBy
				? `required by ${requiredBy}`
				: '',
		sslMode: sslModeFor(engine, read, found !== undefined)
	}
}

function trustFrom(params: URLSearchParams): SslReading {
	for (const [key, value] of params) {
		if (key.toLowerCase() === TRUST_KEY) {
			return {
				ssl: ['true', 'yes', '1'].includes(value.toLowerCase()),
				sslWhy: `from ${key}=${value}`,
				sslMode: 'prefer'
			}
		}
	}
	return { ssl: false, sslWhy: '', sslMode: 'prefer' }
}

function escapeCredential(value: string): string {
	return value.replace(/%(?![0-9a-f]{2})|[#/?@[\]\s]/gi, (char) => encodeURIComponent(char))
}

function hasUnescapedPassword(value: string): boolean {
	const end = value.lastIndexOf('@')
	const authority = value.replace(/^[^:]+:\/\//, '').split(/[/?#]/)[0]
	if (authority.includes('@') || end === -1) return /%(?![0-9a-f]{2})/i.test(authority)
	return !/[?&][\w-]+=/.test(value.slice(0, end))
}

function repairCredentials(value: string): string {
	const parts = value.match(CREDENTIALS)
	if (!parts) return value
	const [, scheme, user, password, rest] = parts
	if (PLACEHOLDER_PASSWORD.test(decode(password))) return `${scheme}${user}@${rest}`
	if (!hasUnescapedPassword(value)) return value
	return `${scheme}${escapeCredential(user)}:${escapeCredential(password)}@${rest}`
}

function withQueryCredentials(value: string): string {
	const [base, query = ''] = value.split('?')
	if (base.includes('@')) return value
	const params = new URLSearchParams(query)
	const user = params.get('user')
	if (!user) return value
	const password = params.get('password')
	const rest = query.split('&').filter((entry) => !/^(user|password)=/i.test(entry))
	const login = encodeURIComponent(user) + (password ? `:${encodeURIComponent(password)}` : '')
	return base.replace('://', `://${login}@`) + (rest.length > 0 ? `?${rest.join('&')}` : '')
}

type Scheme = { value: string; scheme: string; engine: DatabaseType | null }

function resolveScheme(value: string, written: string): Scheme {
	const bare = written.split('+')[0]
	const alias = SCHEME_ALIASES[bare]
	const isTursoHttp =
		WEB_SCHEMES.has(written) && TURSO_HOST.test(value.split(/[/?#]/)[2]?.split(':')[0] ?? '')
	const scheme = alias?.scheme ?? (isTursoHttp ? 'libsql' : bare)
	return {
		value: scheme === written ? value : value.replace(/^[^:]+/, scheme),
		scheme,
		engine: alias?.engine ?? null
	}
}

function detectUrl(written: string, writtenScheme: string): Detection {
	const resolved = resolveScheme(written, writtenScheme)
	const { scheme } = resolved
	if (WEB_SCHEMES.has(scheme) || OTHER_SCHEMES.test(writtenScheme)) {
		return { kind: 'unknown', scheme: writtenScheme }
	}
	const value = withQueryCredentials(repairCredentials(resolved.value))
	const parsed = parseConnectionUrl(value)
	if (!parsed?.type) {
		const exact = Object.entries(PROVIDER_CONFIGS).find(([, config]) =>
			config.protocols.includes(scheme)
		)
		if (exact) return { kind: 'partial', engine: exact[0] as DatabaseType, raw: value }
		return { kind: 'unknown', scheme }
	}

	if (parsed.type === 'sqlite' || parsed.type === 'duckdb') {
		return { kind: 'file', engine: parsed.type, path: value.replace(SCHEME, '$2') }
	}

	let url: URL
	try {
		url = new URL(value)
	} catch {
		return { kind: 'partial', engine: parsed.type, raw: value }
	}
	if (!url.hostname) return { kind: 'partial', engine: parsed.type, raw: value }

	const matched = matchProviderPattern(url.hostname)
	const engine = resolved.engine && !matched?.type ? resolved.engine : parsed.type
	const provider = matched ? matched.displayName.replace(/ DB$/, '') : null
	const host = url.hostname.toLowerCase()
	const account = ACCOUNT_HOSTS.find((entry) => entry.host.test(host))?.account ?? null
	const { ssl, sslWhy, sslMode } =
		engine === 'mssql'
			? trustFrom(url.searchParams)
			: sslFrom(engine, url.searchParams, matched?.requiresSsl ? provider : null)
	const canonical = PROVIDER_CONFIGS[engine].protocols[0]
	const typo = PROVIDER_CONFIGS[engine].protocols.includes(scheme.toLowerCase())
		? null
		: { from: scheme, to: canonical }

	return {
		kind: 'url',
		engine,
		provider,
		account,
		host: url.hostname,
		port: url.port,
		user: decode(url.username),
		password: decode(url.password),
		database: decode(url.pathname.slice(1)),
		ssl,
		sslWhy,
		sslMode,
		pooler: engine === 'postgres' && hasPostgresPoolerMode(value),
		token: url.searchParams.get('authToken') ?? '',
		typo,
		fly: isFlyPublicHost(value),
		raw: value
	}
}

/**
 * @name detect
 * @description Reads a pasted or typed string and works out what it is: a
 * connection URL (with engine, provider and parsed parts), a path to a
 * database or data file, a URL Dora cannot read, or nothing at all. Takes one
 * value; use `findConnection` for text that can hold anything.
 *
 * @example
 * const found = detect('postgres://app:secret@ep-1.neon.tech/shop')
 * if (found?.kind === 'url') console.log(found.engine, found.provider)
 */
export function detect(raw: string): Detection | null {
	if (raw.trim().includes('\n')) return null

	const value = sanitizeConnectionUrl(raw.trim().replace(EXPORT_PREFIX, '')).replace(
		JDBC_PREFIX,
		''
	)
	if (!value) return null

	const file = value.match(FILE_URL)
	if (file && FILE_EXTENSION.test(file[1])) return detectPath(file[1])

	const scheme = value.match(SCHEME)
	if (scheme) return detectUrl(value, scheme[1].toLowerCase())

	if (PATH_LIKE.test(value) || FILE_EXTENSION.test(value)) return detectPath(value)
	return null
}

export function isActionable(detection: Detection | null): detection is ActionableDetection {
	return detection !== null && detection.kind !== 'unknown' && detection.kind !== 'badpath'
}

/**
 * @name withTlsParam
 * @description Replaces every TLS setting in a connection URL with the given
 * query parameter and leaves the other parameters as they were written.
 *
 * @example
 * withTlsParam('postgres://u@db/shop?ssl=true&a=b', 'sslmode=disable')
 * // "postgres://u@db/shop?a=b&sslmode=disable"
 */
export function withTlsParam(url: string, param: string): string {
	const [base, query = ''] = url.split('?')
	const kept = query.split('&').filter((entry) => {
		const key = entry.split('=')[0].toLowerCase()
		return key !== '' && key !== TRUST_KEY && !SSL_KEYS.includes(key)
	})
	const params = param ? [...kept, param] : kept
	return params.length > 0 ? `${base}?${params.join('&')}` : base
}
