import type { Results } from '@electric-sql/pglite'
import type { Pool, PoolClient, QueryResult } from '@neondatabase/serverless'
import { PARSERS } from '../pglite/database'
import type { PostgresDatabase, PostgresQueryable } from '../postgres-database'
import { directNeonUrl } from './neon-url'

const CONNECT_TIMEOUT_MS = 15_000
const IDLE_TIMEOUT_MS = 30_000
const MAX_CONNECTIONS = 4
const ACTIVE_SQL_TRANSACTION = '25001'

const DEFAULT_PARSED_TYPES = new Set([
	16, 21, 23, 114, 700, 701, 3802, 1000, 1005, 1007, 1009, 1015, 1016, 1021, 1022, 1231, 2951
])

type RunOptions = {
	/** Receives the server process id before the SQL is sent; throwing here stops the query. */
	onBackend?: (processId: number) => void
}

export type NeonDatabase = PostgresDatabase & {
	/** Runs SQL console text on a session that is reset afterwards. */
	run(sql: string, options?: RunOptions): Promise<Results[]>
	cancel(processId: number): Promise<void>
	close(): Promise<void>
}

function keepText(value: string): string {
	return value
}

function toError(error: unknown): Error {
	if (error instanceof Error) return error
	return new Error('Could not reach the Neon server. Check your network and the host name.')
}

function isOpenTransactionError(error: unknown): boolean {
	return error instanceof Error && 'code' in error && error.code === ACTIVE_SQL_TRANSACTION
}

function toResults<T>(result: QueryResult): Results<T> {
	return {
		rows: result.rows as T[],
		fields: result.fields.map(({ name, dataTypeID }) => ({ name, dataTypeID })),
		affectedRows: result.rowCount ?? 0
	}
}

async function execOn(client: PoolClient, sql: string): Promise<Results[]> {
	// The driver applies the pool's type parsers only to the first statement of a script.
	const config = { text: sql, types: { getTypeParser: client.getTypeParser.bind(client) } }
	const result: QueryResult | QueryResult[] = await client.query(config)
	return (Array.isArray(result) ? result : [result]).map((entry) =>
		toResults<Results['rows'][number]>(entry)
	)
}

function queryableOf(client: PoolClient): PostgresQueryable {
	return {
		query: async (sql, params) => toResults(await client.query(sql, params)),
		exec: (sql) => execOn(client, sql)
	}
}

async function openPool(url: string): Promise<Pool> {
	const { Pool, types } = await import('@neondatabase/serverless')
	const pool = new Pool({
		connectionString: directNeonUrl(url),
		max: MAX_CONNECTIONS,
		connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
		idleTimeoutMillis: IDLE_TIMEOUT_MS,
		disableWarningInBrowsers: true,
		types: {
			getTypeParser: (id, format) =>
				PARSERS[id] ??
				(DEFAULT_PARSED_TYPES.has(id) ? types.getTypeParser(id, format) : keepText)
		}
	} as ConstructorParameters<typeof Pool>[0])
	pool.on('error', (error: unknown) => {
		console.warn('An idle Neon connection closed:', toError(error).message)
	})
	return pool
}

/**
 * @name createNeonDatabase
 * @description Opens a Neon database straight from the browser. Traffic goes from the tab to Neon over a WebSocket, and nothing is written to disk.
 * @example
 * const db = createNeonDatabase('postgres://app:secret@ep-1.eu-central-1.aws.neon.tech/shop')
 */
export function createNeonDatabase(url: string): NeonDatabase {
	let pool: Promise<Pool> | null = null

	async function connect(): Promise<PoolClient> {
		pool ??= openPool(url)
		try {
			return await (await pool).connect()
		} catch (error) {
			throw toError(error)
		}
	}

	async function withClient<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
		const client = await connect()
		try {
			const result = await run(client)
			client.release()
			return result
		} catch (error) {
			client.release(true)
			throw toError(error)
		}
	}

	return {
		query: (sql, params) => withClient((client) => queryableOf(client).query(sql, params)),

		exec: (sql) => withClient((client) => execOn(client, sql)),

		transaction: (run) =>
			withClient(async (client) => {
				await client.query('BEGIN')
				const result = await run(queryableOf(client))
				await client.query('COMMIT')
				return result
			}),

		run: (sql, options) =>
			withClient(async (client) => {
				const backend = await client.query<{ pid: number }>(
					'SELECT pg_backend_pid() AS pid'
				)
				options?.onBackend?.(backend.rows[0].pid)
				const results = await execOn(client, sql)
				try {
					await client.query('DISCARD ALL')
				} catch (error) {
					if (!isOpenTransactionError(error)) throw error
					throw new Error(
						'The transaction was still open, so it was rolled back. Run BEGIN and COMMIT together in one query.'
					)
				}
				return results
			}),

		cancel: async (processId) => {
			await withClient((client) =>
				client.query('SELECT pg_cancel_backend($1::int)', [processId])
			)
		},

		close: async () => {
			const open = pool
			pool = null
			if (open) await (await open).end()
		}
	}
}

/**
 * @name testNeonConnection
 * @description Opens a Neon database once and closes it again. Throws the server's own message when that fails.
 * @example
 * await testNeonConnection(url)
 */
export async function testNeonConnection(url: string): Promise<void> {
	const db = createNeonDatabase(url)
	try {
		await db.query('SELECT 1')
	} finally {
		await db.close()
	}
}
