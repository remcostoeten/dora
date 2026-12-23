import type { DatabaseType } from '../../types'
import { PROVIDER_CONFIGS, matchProviderPattern } from '../../utils/providers'
import { detect, type Detection, type UrlDetection } from './detect'
import { isServerEngine, type ServerEngine } from './model'

type Quote = '"' | "'" | '`' | ''

type Assignment = {
	key: string
	value: string
	quote: Quote
	isComment: boolean
}

type Candidate = {
	found: Detection
	key: string
	isComment: boolean
	isUnresolved: boolean
}

type Part = 'host' | 'port' | 'user' | 'password' | 'database' | 'ssl' | 'engine'

type Parts = Partial<Record<Part, string>>

const COMMENT = /^\s*(?:#|\/\/|--|;)+\s*/
const SCHEME = /(?:jdbc:)?[a-z][a-z0-9+.-]*:\/\//gi
const FILE_URL = /(?:^|["'`=\s])((?:file|sqlite3?):(?!\/\/)[^"'`\s]+)/i
// One `KEY=value`, `KEY: value` or `"key": "value"` pair with its quote.
const PAIR =
	/["']?([a-z_][\w.-]*)["']?\s*(?::=|=>|=|:(?!\/\/))\s*(?:(["'`])(.*?)\2|([^\s"'`,;{}]+))/gi
// A pair that takes up the rest of its line, so an unquoted value can hold any character.
const WHOLE_LINE =
	/^\s*(?:(?:export|set|env|const|let|var|-e?)\s+)?["']?([a-z_][\w.-]*)["']?\s*[:=]\s*(.*?)\s*[,;]?\s*$/i
const VARIABLE = /\$\{([a-z_]\w*)(?::?-([^}]*))?\}|\$([a-z_]\w*)/gi
const GO_DSN = /([^\s"'`:=]+):([^\s"'`]*)@tcp\(([^)\s]+)\)\/([\w-]*)/i

const DATABASE_KEY =
	/database|(^|_)db(_|$)|postgres|^pg|mysql|maria|cockroach|libsql|turso|mssql|sql/i
const MAIN_KEY = /^(database|db)_?(url|uri)$/i
const SECONDARY_KEY =
	/shadow|test|direct|unpooled|non_?pooling|no_?ssl|replica|read_?only|backup|old|legacy|example|migrat/i
const EXAMPLE_HOST = /^(host|hostname|your[-_].*|.*example\.(com|org))$/i
const OTHER_SERVICE =
	/redis|valkey|smtp|mail|mongo|rabbit|amqp|elastic|opensearch|ftp|ssh|ldap|minio|s3|kafka|sentry|proxy|cache/i

const PART_SUFFIXES: readonly [Part, RegExp][] = [
	['host', /(?:^|_)(?:host_?name|host|server|endpoint)$/],
	['port', /(?:^|_)port$/],
	['user', /(?:^|_)(?:user_?name|user_?id|user|uid|login)$/],
	['password', /(?:^|_)(?:password|passwd|pass|pwd)$/],
	['ssl', /(?:^|_)(?:ssl_?mode|ssl)$/],
	['engine', /(?:^|_)(?:connection|dialect|engine|driver|client|type|provider)$/],
	['database', /(?:^|_)(?:database_?name|database|dbname|db|name)$/]
]

const ENGINE_NAMES: readonly [RegExp, DatabaseType][] = [
	[/cockroach|crdb/i, 'cockroach'],
	[/maria/i, 'mariadb'],
	[/mysql/i, 'mysql'],
	[/postgres|pgsql|^pg/i, 'postgres'],
	[/mssql|sqlserver|sqlsrv/i, 'mssql'],
	[/sqlite/i, 'sqlite']
]

function engineNamed(text: string): DatabaseType | null {
	return ENGINE_NAMES.find(([pattern]) => pattern.test(text))?.[1] ?? null
}

function plainText(raw: string): string {
	return raw
		.replace(/\u200b|\u200c|\u200d|\ufeff/g, '')
		.replace(/\u00a0/g, ' ')
		.replace(/[\u201c\u201d]/g, '"')
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/\\\r?\n\s*/g, ' ')
		.replace(/\\(["'])/g, '$1')
		.trim()
}

function unquote(value: string): { value: string; quote: Quote } {
	const quoted = value.match(/^(["'`])(.*)\1/)
	if (quoted) return { value: quoted[2], quote: quoted[1] as Quote }
	return { value: value.replace(/\s+#.*$/, ''), quote: '' }
}

function assignmentsIn(line: string, isComment: boolean): Assignment[] {
	const pairs = [...line.matchAll(PAIR)]
		.filter((match) => !line.slice(0, match.index).endsWith('${'))
		.map(([, key, quote, quoted, bare]) => ({
			key,
			value: quoted ?? bare,
			quote: (quote ?? '') as Quote,
			isComment
		}))
	if (pairs.length > 1) return pairs
	const whole = line.match(WHOLE_LINE)
	return whole ? [{ key: whole[1], isComment, ...unquote(whole[2]) }] : pairs
}

function expand(value: string, variables: Map<string, string>, depth = 0): string {
	if (depth > 3) return value
	const next = value.replace(VARIABLE, (text, braced, fallback, bare) => {
		return variables.get(braced ?? bare) ?? fallback ?? text
	})
	return next === value ? value : expand(next, variables, depth + 1)
}

function urlAt(line: string, start: number): string {
	const opener = line[start - 1] ?? ''
	const rest = line.slice(start)
	const close = /["'`]/.test(opener) ? rest.indexOf(opener) : -1
	const value = close === -1 ? rest.split(/[\s"'`]/)[0] : rest.slice(0, close)
	return value.replace(/[,;)\]}>\\]+$/, '')
}

function keyBefore(line: string, start: number): string {
	const keys = [...line.slice(0, start).matchAll(/([a-z_][\w.-]*)["']?\s*[:=]\s*/gi)]
	return keys.at(-1)?.[1] ?? ''
}

function withEngineFromKey(found: Detection | null, key: string): Detection | null {
	if (found?.kind !== 'url') return found
	const named = engineNamed(key)
	const isSameFamily =
		(found.engine === 'mysql' && named === 'mariadb') ||
		(found.engine === 'postgres' && named === 'cockroach')
	return isSameFamily && named ? { ...found, engine: named } : found
}

function candidatesIn(
	line: string,
	isComment: boolean,
	variables: Map<string, string>
): Candidate[] {
	const candidates: Candidate[] = []

	function add(value: string, key: string) {
		const expanded = expand(value, variables)
		const isLocalLibsql = /libsql|turso/i.test(key) && /^https?:/i.test(expanded)
		const url = isLocalLibsql ? expanded.replace(/^https?/i, 'libsql') : expanded
		const found = withEngineFromKey(detect(url), key)
		if (!found) return
		candidates.push({ found, key, isComment, isUnresolved: /\$\{|\$[a-z_]/i.test(expanded) })
	}

	for (const match of line.matchAll(SCHEME)) {
		add(urlAt(line, match.index), keyBefore(line, match.index))
	}
	const file = line.match(FILE_URL)
	if (file) add(file[1], keyBefore(line, file.index ?? 0) || keyBefore(line, line.length))

	const dsn = line.match(GO_DSN)
	if (dsn) {
		const [, user, password, address, database] = dsn
		const login = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`
		add(`mysql://${login}@${address}/${database}`, keyBefore(line, dsn.index ?? 0))
	}
	if (candidates.length === 0 && /\bpsql\s/i.test(line)) add(line, '')
	return candidates
}

function scoreOf({ found, key, isComment, isUnresolved }: Candidate): number {
	let score = found.kind === 'url' ? 100 : found.kind === 'file' ? 90 : 20
	if (MAIN_KEY.test(key)) score += 40
	else if (DATABASE_KEY.test(key)) score += 20
	if (SECONDARY_KEY.test(key)) score -= 30
	if (isUnresolved) score -= 50
	if (isComment) score -= 200
	if (found.kind === 'url') {
		if (found.password) score += 5
		if (EXAMPLE_HOST.test(found.host)) score -= 40
	}
	return score
}

function isOpenable(found: Detection): boolean {
	return found.kind === 'url' || found.kind === 'partial' || found.kind === 'file'
}

function bestOf(candidates: Candidate[]): Candidate | null {
	return candidates
		.filter((candidate) => isOpenable(candidate.found))
		.reduce<Candidate | null>(
			(best, next) => (!best || scoreOf(next) > scoreOf(best) ? next : best),
			null
		)
}

function partOf(key: string): { part: Part; prefix: string } | null {
	const name = key
		.replace(/([a-z])([A-Z])/g, '$1_$2')
		.replace(/[.\s-]/g, '_')
		.toLowerCase()
		.replace(/^pg(?=[a-z])/, 'pg_')
	for (const [part, suffix] of PART_SUFFIXES) {
		if (suffix.test(name)) return { part, prefix: name.replace(suffix, '') }
	}
	return null
}

function groupParts(assignments: Assignment[]): Map<string, Parts> {
	const groups = new Map<string, Parts>()
	for (const { key, value } of assignments) {
		const match = partOf(key)
		if (!match || value === '' || OTHER_SERVICE.test(match.prefix)) continue
		const parts = groups.get(match.prefix) ?? {}
		parts[match.part] ??= value
		groups.set(match.prefix, parts)
	}
	return groups
}

function engineFor(prefix: string, parts: Parts, current: ServerEngine): DatabaseType {
	const named = engineNamed(parts.engine ?? '') ?? engineNamed(prefix)
	if (named) return named
	const byHost = matchProviderPattern(parts.host ?? '')?.type
	if (byHost) return byHost
	const port = Number(parts.port)
	if (port === 6543 || port === 6432) return 'postgres'
	if (port === PROVIDER_CONFIGS[current].defaultPort) return current
	const byPort = Object.entries(PROVIDER_CONFIGS).find(
		([, config]) => port > 0 && config.defaultPort === port
	)
	return byPort ? (byPort[0] as DatabaseType) : current
}

function sslQueryOf(engine: DatabaseType, value: string | undefined): string {
	if (!value || engine === 'mssql') return ''
	if (/^(false|0|off|no)$/i.test(value)) return '?sslmode=disable'
	return /^(true|1|on|yes)$/i.test(value)
		? '?sslmode=require'
		: `?sslmode=${encodeURIComponent(value.toLowerCase())}`
}

function connectionFromParts(
	prefix: string,
	parts: Parts,
	current: ServerEngine
): Detection | null {
	const engine = engineFor(prefix, parts, current)
	if (engine === 'sqlite') return parts.database ? detect(parts.database) : null
	if (!isServerEngine(engine)) return null

	const isDatabasePrefix = prefix !== '' && DATABASE_KEY.test(prefix)
	const hasLogin = parts.user !== undefined || parts.database !== undefined
	const canAssumeLocal =
		isDatabasePrefix && parts.user !== undefined && parts.password !== undefined
	if (!hasLogin || (!parts.host && !canAssumeLocal)) return null
	if (!isDatabasePrefix && !parts.database) return null

	const [host, hostPort] = (parts.host ?? 'localhost').replace(/^tcp:/i, '').split(/[:,]/)
	const port = parts.port ?? hostPort
	const login = parts.user
		? encodeURIComponent(parts.user) +
			(parts.password ? `:${encodeURIComponent(parts.password)}` : '') +
			'@'
		: ''
	const address = `${host}${port ? `:${port}` : ''}`
	const database = encodeURIComponent(parts.database ?? '')
	const found = detect(
		`${PROVIDER_CONFIGS[engine].protocols[0]}://${login}${address}/${database}${sslQueryOf(engine, parts.ssl)}`
	)
	return found?.kind === 'url' ? { ...found, engine } : null
}

function fromParts(assignments: Assignment[], current: ServerEngine): Detection | null {
	const groups = [...groupParts(assignments)].sort(
		([a], [b]) => Number(SECONDARY_KEY.test(a)) - Number(SECONDARY_KEY.test(b))
	)
	for (const [prefix, parts] of groups) {
		const found = connectionFromParts(prefix, parts, current)
		if (found) return found
	}
	return null
}

function fromKeyValueString(value: string, current: ServerEngine): Detection | null {
	if (!/^\s*[a-z ]+=[^;]*;/i.test(value)) return null
	const pairs = value.split(';').flatMap((entry): Assignment[] => {
		const [key, ...rest] = entry.split('=')
		if (rest.length === 0) return []
		const { value: text, quote } = unquote(rest.join('=').trim())
		return [{ key: key.trim().replace(/\s+/g, '_'), value: text, quote, isComment: false }]
	})
	const has = (pattern: RegExp) => pairs.some(({ key }) => pattern.test(key))
	const isPostgres = has(/^host$/i)
	const isMySql = has(/^server$/i) && has(/^port$/i)
	if (!isPostgres && !isMySql) return detect(value)
	const family = isPostgres ? 'postgres' : 'mysql'
	const isCurrentFamily =
		PROVIDER_CONFIGS[current].protocols[0] === PROVIDER_CONFIGS[family].protocols[0]
	return fromParts(pairs, isCurrentFamily ? current : family)
}

function withToken(found: UrlDetection, assignments: Assignment[]): UrlDetection {
	if (found.engine !== 'libsql' || found.token) return found
	const token = assignments.find(({ key }) => /auth_?token$|(turso|libsql).*token$/i.test(key))
	return token ? { ...found, token: token.value } : found
}

/**
 * @name findConnection
 * @description Finds the one database connection in text that can hold
 * anything: a bare URL, a whole env file, a config or code snippet, a psql
 * command, a driver connection string, or separate host, user and password
 * variables. The main database URL wins over test, direct and commented ones.
 * `current` decides the engine when the text does not name one.
 *
 * @example
 * const found = findConnection('PORT=3000\nDB_URL="mysql://app:pw@db/shop"', 'postgres')
 * if (found?.kind === 'url') console.log(found.engine) // "mysql"
 */
export function findConnection(raw: string, current: ServerEngine): Detection | null {
	const text = plainText(raw)
	if (!text) return null

	const lines = text
		.split(/\r?\n/)
		.filter((line) => line.trim() !== '')
		.map((line) => ({ text: line.replace(COMMENT, ''), isComment: COMMENT.test(line) }))
	const assignments = lines.flatMap((line) => assignmentsIn(line.text, line.isComment))
	const active = assignments.filter((entry) => !entry.isComment)
	const variables = new Map(active.map(({ key, value }) => [key, value]))
	const resolved = active.map((entry) =>
		entry.quote === "'" ? entry : { ...entry, value: expand(entry.value, variables) }
	)

	const candidates = lines.flatMap((line) => candidatesIn(line.text, line.isComment, variables))
	const best = bestOf(candidates)
	if (best && !best.isComment && !best.isUnresolved && best.found.kind !== 'partial') {
		return best.found.kind === 'url' ? withToken(best.found, active) : best.found
	}

	const values = [text, ...active.map(({ value }) => value)]
	for (const value of values) {
		const found = value.includes('\n') ? null : fromKeyValueString(value, current)
		if (found?.kind === 'url') return found
	}

	const composed = fromParts(resolved, current)
	if (composed) return composed
	if (best) return best.found

	const unreadable = candidates.find(
		({ found, isComment }) =>
			!isComment && found.kind === 'unknown' && !/^(https?|wss?)$/.test(found.scheme)
	)
	return unreadable?.found ?? (text.includes('\n') ? null : detect(text))
}
