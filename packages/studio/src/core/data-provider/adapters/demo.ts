import { PERF_FIXTURES } from '../mock-data'
import type { DataAdapter } from '../types'
import { createMockAdapter } from './mock'
import { createNeonAdapter } from './neon/adapter'
import { createPgliteAdapter } from './pglite/adapter'

/**
 * @name createDemoAdapter
 * @description Picks the browser adapter: real Postgres via PGlite for the demo plus the user's own Neon databases, or the plain in-memory mock when the performance harness asks for its large fixtures.
 * @example
 * const adapter = createDemoAdapter()
 */
export function createDemoAdapter(): DataAdapter {
	return PERF_FIXTURES ? createMockAdapter() : createNeonAdapter(createPgliteAdapter())
}
