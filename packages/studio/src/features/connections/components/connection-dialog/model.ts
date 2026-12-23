import type { DatabaseType, SshAuthMethod, SslMode } from '../../types'

export type IntegrationKey =
	| 'supabase'
	| 'turso'
	| 'neon'
	| 'cloudflare'
	| 'xata'
	| 'planetscale'
	| 'vercel'
	| 'posthog'

export type ServerEngine = 'postgres' | 'mysql' | 'mariadb' | 'cockroach' | 'mssql'

export type SourceId = DatabaseType | IntegrationKey

export type SourceKind = 'server' | 'file' | 'libsql' | 'provider' | 'managed'

export type FormState = {
	host: string
	port: string
	user: string
	password: string
	database: string
	sslMode: SslMode
	trustCertificate: boolean
	pooler: boolean
	useString: boolean
	connStr: string
	path: string
	url: string
	token: string
	sshOn: boolean
	sshHost: string
	sshPort: string
	sshUser: string
	sshAuth: SshAuthMethod
	sshPassword: string
	sshKeyPath: string
	sshFingerprint: string
	clearSavedPassword: boolean
}

export type FormKey = keyof FormState

export type ErrorKey = FormKey | 'name' | 'prov'

export type Errors = Partial<Record<ErrorKey, string>>

export type TestPhase =
	| { name: 'idle' }
	| { name: 'testing' }
	| { name: 'success'; ms: number; engine?: string | null }
	| { name: 'error'; message: string }
	| { name: 'desktop-only' }

export const SERVER_ENGINES: readonly ServerEngine[] = [
	'postgres',
	'mysql',
	'mariadb',
	'cockroach',
	'mssql'
]

export const SSL_MODES: Record<ServerEngine, readonly SslMode[]> = {
	postgres: ['disable', 'prefer', 'require', 'verify-full'],
	cockroach: ['disable', 'prefer', 'require', 'verify-full'],
	mysql: ['disable', 'require'],
	mariadb: ['disable', 'require'],
	mssql: []
}

export const SSH_ERROR_KEYS: readonly FormKey[] = [
	'sshHost',
	'sshUser',
	'sshKeyPath',
	'sshPassword'
]

export const FIELD_LABELS: Record<ErrorKey, string> = {
	host: 'Host',
	port: 'Port',
	user: 'Username',
	password: 'Password',
	database: 'Database',
	sslMode: 'SSL mode',
	trustCertificate: 'Server certificate',
	pooler: 'Pooler mode',
	useString: 'Connection mode',
	connStr: 'Connection URL',
	path: 'File path',
	url: 'Database URL',
	token: 'Auth token',
	sshOn: 'SSH tunnel',
	sshHost: 'SSH host',
	sshPort: 'SSH port',
	sshUser: 'SSH username',
	sshAuth: 'SSH authentication',
	sshPassword: 'SSH password',
	sshKeyPath: 'Private key',
	sshFingerprint: 'Host key fingerprint',
	clearSavedPassword: 'Saved password',
	name: 'Name',
	prov: 'Account'
}

export function isServerEngine(type: SourceId): type is ServerEngine {
	return (SERVER_ENGINES as readonly string[]).includes(type)
}

/**
 * @name nearestSslMode
 * @description Translates a TLS mode to the closest one the engine offers, so
 * a mode survives a switch between engines without weakening it.
 *
 * @example
 * nearestSslMode('mysql', 'verify-full') // "require"
 */
export function nearestSslMode(engine: ServerEngine, mode: SslMode): SslMode {
	if (engine !== 'mysql' && engine !== 'mariadb') return mode
	return mode === 'require' || mode === 'verify-full' ? 'require' : 'disable'
}

export function blankForm(): FormState {
	return {
		host: '',
		port: '',
		user: '',
		password: '',
		database: '',
		sslMode: 'prefer',
		trustCertificate: false,
		pooler: false,
		useString: false,
		connStr: '',
		path: '',
		url: '',
		token: '',
		sshOn: false,
		sshHost: '',
		sshPort: '22',
		sshUser: '',
		sshAuth: 'keyfile',
		sshPassword: '',
		sshKeyPath: '',
		sshFingerprint: '',
		clearSavedPassword: false
	}
}
