import type { PGliteInterface } from '@electric-sql/pglite'
import type { TableInfo } from '@studio/lib/bindings'
import { MOCK_SCHEMAS, MOCK_TABLE_DATA } from '../../mock-data'
import type { PostgresQueryable } from '../postgres-database'
import { claimDemo } from './demo-claim'
import { clearDemoChange, demoChangeOf, markDemoUnsaved } from '../../demo-state'
import { buildSeedScript, quoteIdent } from './seed'

const INT8 = 20
const DATE = 1082
const TIME = 1083
const TIMESTAMP = 1114
const TIMESTAMPTZ = 1184

function keepText(value: string): string {
	return value
}

function parseInt8(value: string): number | string {
	const parsed = Number(value)
	return Number.isSafeInteger(parsed) ? parsed : value
}

export const PARSERS: Record<number, (value: string) => number | string> = {
	[INT8]: parseInt8,
	[DATE]: keepText,
	[TIME]: keepText,
	[TIMESTAMP]: keepText,
	[TIMESTAMPTZ]: keepText
}

export type DemoDatabase = PGliteInterface

const databases = new Map<string, Promise<DemoDatabase>>()
const ready = new Set<string>()

/**
 * @name demoTables
 * @description The schema tables a demo connection seeds, from the shared demo fixtures.
 * @example
 * demoTables('demo-hr-004')
 */
export function demoTables(connectionId: string): TableInfo[] {
	return MOCK_SCHEMAS[connectionId]?.tables ?? []
}

/**
 * @name demoRows
 * @description The fixture rows for one table of a demo connection.
 * @example
 * demoRows('demo-ecommerce-001', 'products')
 */
export function demoRows(connectionId: string, tableName: string): Record<string, unknown>[] {
	return MOCK_TABLE_DATA[`${connectionId}:${tableName}`] ?? []
}

function canUseWorker(): boolean {
	return typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && 'locks' in navigator
}

async function startWorker(connectionId: string, dataDir?: string): Promise<DemoDatabase> {
	const { PGliteWorker } = await import('@electric-sql/pglite/worker')
	const worker = new Worker(new URL('./pglite.worker.ts', import.meta.url), { type: 'module' })
	const failed = new Promise<never>((_, reject) => {
		worker.addEventListener(
			'error',
			(event) =>
				reject(
					new Error(
						`The Postgres worker failed to start: ${event.message || 'load error'}`
					)
				),
			{ once: true }
		)
	})
	try {
		// Its own id keeps PGlite from sharing the database with other tabs, which loses queries when a tab closes.
		const id = `${connectionId}-${crypto.randomUUID()}`
		const db = await Promise.race([PGliteWorker.create(worker, { id, dataDir }), failed])
		await Promise.race([db.waitReady, failed])
		return db
	} catch (error) {
		worker.terminate()
		throw error
	}
}

async function startStored(connectionId: string): Promise<DemoDatabase | null> {
	const release = await claimDemo(connectionId)
	if (!release) {
		markDemoUnsaved(connectionId, 'other-tab')
		return null
	}
	try {
		const db = await startWorker(connectionId, `idb://dora-${connectionId}`)
		await prepareDemoDatabase(connectionId, db)
		return db
	} catch (error) {
		release()
		console.warn('This browser cannot store the demo database:', error)
		markDemoUnsaved(connectionId, 'blocked')
		return null
	}
}

async function startInMemory(connectionId: string): Promise<DemoDatabase> {
	const db = await startWorker(connectionId)
	await db.exec(sampleScript(connectionId))
	return db
}

async function startPostgres(connectionId: string): Promise<DemoDatabase> {
	if (canUseWorker()) {
		return (await startStored(connectionId)) ?? startInMemory(connectionId)
	}
	markDemoUnsaved(connectionId, 'blocked')
	const { PGlite } = await import('@electric-sql/pglite')
	const db = await PGlite.create()
	await db.exec(sampleScript(connectionId))
	return db
}

function sampleScript(connectionId: string): string {
	return buildSeedScript(demoTables(connectionId), (table) => demoRows(connectionId, table))
}

type Seeded = { name: string; wanted: string; current: string | null }

/**
 * @name prepareDemoDatabase
 * @description Fills a stored demo database with its sample data when it is new, when Dora has newer sample data and the user changed nothing, or when the user asked for a reset. Runs in one transaction, so a reload halfway never leaves a partly filled database.
 * @example
 * await prepareDemoDatabase('demo-hr-004', db)
 */
export async function prepareDemoDatabase(connectionId: string, db: DemoDatabase) {
	const script = sampleScript(connectionId)
	const isSeeded = await db.transaction(async (tx) => {
		const { rows } = await tx.query<Seeded>(
			`SELECT datname AS name, md5($1) AS wanted, shobj_description(oid, 'pg_database') AS current
			 FROM pg_database WHERE datname = current_database()`,
			[script]
		)
		const { name, wanted, current } = rows[0]
		const change = demoChangeOf(connectionId)
		const isCurrent = current === wanted || (current !== null && change === 'changed')
		if (isCurrent && change !== 'reset') return false
		await tx.exec(script)
		await tx.exec(`COMMENT ON DATABASE ${quoteIdent(name)} IS '${wanted}'`)
		return true
	})
	if (isSeeded) clearDemoChange(connectionId)
}

/**
 * @name nextTransactionId
 * @description Reads the id Postgres hands to the next transaction that writes. It only moves when something was written, whatever the SQL looked like.
 * @example
 * const before = await nextTransactionId(db)
 */
export async function nextTransactionId(db: PostgresQueryable): Promise<string> {
	const { rows } = await db.query<{ id: string }>(
		'SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS id'
	)
	return rows[0].id
}

async function createDatabase(connectionId: string): Promise<DemoDatabase> {
	const db = await startPostgres(connectionId)
	Object.assign(db.parsers, PARSERS)
	ready.add(connectionId)
	return db
}

/**
 * @name openDemoDatabase
 * @description Loads PGlite on first use, in a worker when the browser supports it, and opens the Postgres database of a demo connection. The database is stored in this browser, so changes survive a reload. A second tab, or a browser without storage, gets its own copy in memory.
 * @example
 * const db = await openDemoDatabase('demo-ecommerce-001')
 */
export function openDemoDatabase(connectionId: string): Promise<DemoDatabase> {
	let database = databases.get(connectionId)
	if (!database) {
		database = createDatabase(connectionId)
		database.catch(function () {
			databases.delete(connectionId)
		})
		databases.set(connectionId, database)
	}
	return database
}

/**
 * @name isDemoDatabaseReady
 * @description Whether a demo connection's Postgres database has finished loading and seeding.
 * @example
 * if (!isDemoDatabaseReady(id)) renderSnapshot()
 */
export function isDemoDatabaseReady(connectionId: string): boolean {
	return ready.has(connectionId)
}
