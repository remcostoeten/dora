import type { ConnectionInfo, DatabaseInfo } from '@studio/lib/bindings'
import { backendToFrontendConnection } from '@studio/features/connections/utils/mapping'
import type { AdapterResult, DataAdapter } from '../../types'
import {
	allocateQueryId,
	lastResultWithFields,
	schemaChanged,
	toQueryResult
} from '../pglite/adapter'
import { PG_DEMO_CONNECTION_IDS } from '../../demo-connection-ids'
import { MOCK_CONNECTIONS } from '../../mock-data'
import { createConnectionVault, type ConnectionVault } from './connection-vault'
import { createNeonConnectionId, neonConnections } from './connections'
import { createNeonDatabase } from './database'
import { neonUrlOf } from './neon-url'

const SLOW_QUERY_MS = 30_000
const CANCELLED = 'Query cancelled'
const NEEDS_DESKTOP =
	'The web version can only open Neon databases. Use the desktop app for this one.'

type RunningQuery = {
	connectionId: string
	processId: number | null
	isCancelled: boolean
}

function ok<T>(data: T): AdapterResult<T> {
	return { ok: true, data }
}

function err<T>(error: string): AdapterResult<T> {
	return { ok: false, error }
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

function isDemo({ id }: { id: string }): boolean {
	return PG_DEMO_CONNECTION_IDS.includes(id)
}

function serverOf(info: DatabaseInfo): string | null {
	if (!('Postgres' in info) || info.Postgres.ssh_config) return null
	try {
		const { username, password, host, pathname } = new URL(info.Postgres.connection_string)
		return [username, password, host, pathname].join(' ')
	} catch {
		return null
	}
}

/**
 * @name createNeonAdapter
 * @description Adds the user's own Neon databases to the browser adapter and lists only databases that really run: the PGlite demos and Neon. Neon connections are kept encrypted in this browser and never reach a Dora server. Anything else is refused, so its password is never stored. Table reads and edits fall through to the shared Postgres code in the base adapter.
 * @example
 * const adapter = createNeonAdapter(createPgliteAdapter())
 */
export function createNeonAdapter(
	base: DataAdapter,
	vault: ConnectionVault = createConnectionVault()
): DataAdapter {
	const running = new Map<number, RunningQuery>()
	let restored: Promise<void> | null = null

	async function readVault() {
		try {
			for (const info of await vault.load()) {
				const url = neonUrlOf(info.database_type)
				if (!url || neonConnections.has(info.id)) continue
				neonConnections.set(info.id, { info, db: createNeonDatabase(url), isSaved: true })
			}
		} catch (error) {
			console.warn('Saved connections could not be read:', messageOf(error))
		}
	}

	function restore(): Promise<void> {
		restored ??= readVault()
		return restored
	}

	async function trySave(info: ConnectionInfo): Promise<boolean> {
		try {
			await vault.save(info)
			return true
		} catch (error) {
			console.warn('This browser could not save the connection:', messageOf(error))
			return false
		}
	}

	function frontendConnections() {
		return [...neonConnections.values()].map(({ info }) => backendToFrontendConnection(info))
	}

	async function cancel(query: RunningQuery) {
		query.isCancelled = true
		const connection = neonConnections.get(query.connectionId)
		if (query.processId !== null) await connection?.db.cancel(query.processId)
	}

	async function forget(connectionId: string) {
		const connection = neonConnections.get(connectionId)
		neonConnections.delete(connectionId)
		schemaChanged(connectionId)
		await connection?.db.close()
	}

	return {
		...base,

		async bootstrap() {
			const [result] = await Promise.all([base.bootstrap(), restore()])
			if (!result.ok) return result
			return ok({
				...result.data,
				connections: [...result.data.connections.filter(isDemo), ...frontendConnections()]
			})
		},

		async getConnections() {
			const [result] = await Promise.all([base.getConnections(), restore()])
			return result.ok
				? ok([...result.data.filter(isDemo), ...frontendConnections()])
				: result
		},

		async addConnection(name: string, databaseType: DatabaseInfo) {
			const url = neonUrlOf(databaseType)
			if (!url) return err(NEEDS_DESKTOP)
			const now = Date.now()
			const info = {
				id: createNeonConnectionId(),
				name,
				database_type: databaseType,
				connected: false,
				last_connected_at: null,
				created_at: now,
				updated_at: now,
				pin_hash: null,
				favorite: false,
				color: null,
				sort_order: null
			}
			const isSaved = await trySave(info)
			neonConnections.set(info.id, { info, db: createNeonDatabase(url), isSaved })
			return ok(backendToFrontendConnection(info))
		},

		async updateConnection(id, name, databaseType, clearPassword) {
			const url = neonUrlOf(databaseType)
			const connection = neonConnections.get(id)
			if (!connection) {
				if (url) return err('Add the Neon database as a new connection instead.')
				const demo = MOCK_CONNECTIONS.find((entry) => entry.id === id)
				if (!demo || serverOf(demo.database_type) !== serverOf(databaseType)) {
					return err(NEEDS_DESKTOP)
				}
				return base.updateConnection(id, name, demo.database_type, clearPassword)
			}
			if (!url) return err(NEEDS_DESKTOP)
			const info = {
				...connection.info,
				name,
				database_type: databaseType,
				connected: false,
				updated_at: Date.now()
			}
			const isSaved = await trySave(info)
			if (connection.isSaved && !isSaved) {
				return err('This browser could not save the change.')
			}
			await forget(id)
			neonConnections.set(id, { info, db: createNeonDatabase(url), isSaved })
			return ok(backendToFrontendConnection(info))
		},

		async removeConnection(id) {
			const connection = neonConnections.get(id)
			if (!connection) return base.removeConnection(id)
			try {
				if (connection.isSaved) await vault.remove(id)
			} catch (error) {
				return err(messageOf(error))
			}
			await forget(id)
			return ok(undefined)
		},

		async connectToDatabase(connectionId) {
			const connection = neonConnections.get(connectionId)
			if (!connection) return base.connectToDatabase(connectionId)
			try {
				await connection.db.query('SELECT 1')
				connection.info.connected = true
				connection.info.last_connected_at = Date.now()
				return ok({ connected: true, fileSources: null, error: null })
			} catch (error) {
				connection.info.connected = false
				return err(messageOf(error))
			}
		},

		async disconnectFromDatabase(connectionId) {
			const connection = neonConnections.get(connectionId)
			if (!connection) return base.disconnectFromDatabase(connectionId)
			connection.info.connected = false
			await connection.db.close()
			return ok(undefined)
		},

		async testConnection(connectionId) {
			const connection = neonConnections.get(connectionId)
			if (!connection) return base.testConnection(connectionId)
			try {
				await connection.db.query('SELECT 1')
				return ok(true)
			} catch (error) {
				return err(messageOf(error))
			}
		},

		async executeQuery(connectionId, query, options) {
			const connection = neonConnections.get(connectionId)
			if (!connection) return base.executeQuery(connectionId, query, options)
			const queryId = allocateQueryId()
			const state: RunningQuery = { connectionId, processId: null, isCancelled: false }
			running.set(queryId, state)
			options?.onStarted?.([queryId])
			const slowTimer = setTimeout(() => options?.onSlow?.(SLOW_QUERY_MS), SLOW_QUERY_MS)
			try {
				const startedAt = performance.now()
				const results = await connection.db.run(query, {
					onBackend: (processId) => {
						if (state.isCancelled) throw new Error(CANCELLED)
						state.processId = processId
					}
				})
				const result = toQueryResult(lastResultWithFields(results), startedAt)
				options?.onRows?.(result)
				return ok(result)
			} catch (error) {
				return err(state.isCancelled ? CANCELLED : messageOf(error))
			} finally {
				clearTimeout(slowTimer)
				running.delete(queryId)
				schemaChanged(connectionId)
			}
		},

		async cancelQueries(queryIds) {
			const own = queryIds.flatMap((queryId) => running.get(queryId) ?? [])
			await Promise.all([...own.map(cancel), base.cancelQueries(queryIds)])
		},

		async cancelActiveQuery(connectionId) {
			if (!neonConnections.has(connectionId)) return base.cancelActiveQuery(connectionId)
			const own = [...running.values()].filter((query) => query.connectionId === connectionId)
			await Promise.all(own.map(cancel))
		},

		async getQueryHistory(connectionId, limit) {
			if (neonConnections.has(connectionId)) return ok([])
			return base.getQueryHistory(connectionId, limit)
		},

		async getDatabaseDDL(connectionId) {
			if (!neonConnections.has(connectionId)) return base.getDatabaseDDL(connectionId)
			return err('Exporting the schema of a Neon database needs the desktop app.')
		}
	}
}
