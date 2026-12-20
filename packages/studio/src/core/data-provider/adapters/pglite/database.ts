import type { PGliteInterface } from '@electric-sql/pglite'
import type { TableInfo } from '@studio/lib/bindings'
import { MOCK_SCHEMAS, MOCK_TABLE_DATA } from '../../mock-data'
import { buildSeedPlan } from './seed'

export const PG_DEMO_CONNECTION_IDS = ['demo-ecommerce-001', 'demo-analytics-003', 'demo-hr-004']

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

const PARSERS = {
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

async function startPostgres(connectionId: string): Promise<DemoDatabase> {
	if (canUseWorker()) {
		const { PGliteWorker } = await import('@electric-sql/pglite/worker')
		const worker = new Worker(new URL('./pglite.worker.ts', import.meta.url), {
			type: 'module'
		})
		const failed = new Promise<never>(function (_, reject) {
			worker.addEventListener(
				'error',
				function (event) {
					reject(
						new Error(
							`The Postgres worker failed to start: ${event.message || 'load error'}`
						)
					)
				},
				{ once: true }
			)
		})
		try {
			const db = await Promise.race([
				PGliteWorker.create(worker, { id: `${connectionId}-${crypto.randomUUID()}` }),
				failed
			])
			await Promise.race([db.waitReady, failed])
			return db
		} catch (error) {
			worker.terminate()
			throw error
		}
	}
	const { PGlite } = await import('@electric-sql/pglite')
	return PGlite.create()
}

async function createDatabase(connectionId: string): Promise<DemoDatabase> {
	const db = await startPostgres(connectionId)
	Object.assign(db.parsers, PARSERS)
	const plan = buildSeedPlan(demoTables(connectionId), function (table) {
		return demoRows(connectionId, table)
	})
	await db.exec(plan.script)
	for (const statement of plan.foreignKeys) {
		await db.exec(statement).catch(function () {})
	}
	ready.add(connectionId)
	return db
}

/**
 * @name openDemoDatabase
 * @description Loads PGlite on first use, in a worker when the browser supports it, and seeds an in-memory Postgres database for a demo connection. Each tab gets its own database, later calls share it, and nothing persists across reloads.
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
