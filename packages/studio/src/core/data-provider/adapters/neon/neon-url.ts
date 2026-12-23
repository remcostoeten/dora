import type { DatabaseInfo } from '@studio/lib/bindings'

const NEON_HOST_SUFFIX = '.neon.tech'

/**
 * @name isNeonHost
 * @description Whether a host belongs to Neon, whose databases a browser can reach over a WebSocket without a server in between.
 * @example
 * isNeonHost('ep-cool-123.eu-central-1.aws.neon.tech') // true
 */
export function isNeonHost(host: string): boolean {
	return host.trim().toLowerCase().endsWith(NEON_HOST_SUFFIX)
}

/**
 * @name neonUrlOf
 * @description The connection string when a connection points at Neon without an SSH tunnel, or null when a browser cannot reach it.
 * @example
 * const url = neonUrlOf(databaseInfo)
 */
export function neonUrlOf(info: DatabaseInfo): string | null {
	if (!('Postgres' in info) || info.Postgres.ssh_config) return null
	const url = info.Postgres.connection_string
	try {
		return isNeonHost(new URL(url).hostname) ? url : null
	} catch {
		return null
	}
}

/**
 * @name directNeonUrl
 * @description Points a pooled Neon URL at the compute itself. The pooler shares server sessions between clients, so a backend id read there cannot be used to cancel a query.
 * @example
 * directNeonUrl('postgres://app:secret@ep-1-pooler.eu-central-1.aws.neon.tech/shop')
 */
export function directNeonUrl(url: string): string {
	const parsed = new URL(url)
	parsed.hostname = parsed.hostname.replace(/^([^.]+)-pooler\./, '$1.')
	return parsed.toString()
}
