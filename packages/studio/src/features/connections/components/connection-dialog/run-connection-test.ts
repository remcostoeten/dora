import { commands, type DatabaseInfo } from '@studio/lib/bindings'
import { neonUrlOf } from '@studio/core/data-provider/adapters/neon/neon-url'
import { isDesktopOnlyError, isTauriRuntime } from '@studio/core/platform/runtime'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import type { Connection } from '../../types'
import { frontendToBackendDatabaseInfo } from '../../utils/mapping'
import type { NewConnection } from './connection-mapping'
import type { TestOutcome } from './store'

/**
 * @name readEngineVersion
 * @description Reads the engine label for SQLite and libSQL connections after a passing test, so the test panel can show which SQLite version runs the queries. Returns null for other engines or when the read fails.
 * @example
 * const engine = await readEngineVersion(info)
 */
export async function readEngineVersion(info: DatabaseInfo): Promise<string | null> {
	if (!('SQLite' in info) && !('LibSQL' in info)) return null
	try {
		const result = await commands.getEngineVersion(info)
		return result.status === 'ok' ? result.data : null
	} catch {
		return null
	}
}

/**
 * @name runConnectionTest
 * @description Asks the backend to open the connection described by the draft
 * and reports the outcome. The draft goes through the same mapping the save
 * path uses, so a passing test means the saved connection will open.
 *
 * @example
 * const outcome = await runConnectionTest(draft, null)
 * if (outcome.kind === 'failed') showError(outcome.message)
 */
export async function runConnectionTest(
	draft: NewConnection,
	editingId: string | null
): Promise<TestOutcome> {
	try {
		const info = frontendToBackendDatabaseInfo({
			...draft,
			id: editingId ?? '',
			createdAt: 0
		} satisfies Connection)
		if (typeof __DORA_INCLUDE_DEMO__ === 'undefined' || __DORA_INCLUDE_DEMO__) {
			const neonUrl = isTauriRuntime() ? null : neonUrlOf(info)
			if (neonUrl) {
				const { testNeonConnection } =
					await import('@studio/core/data-provider/adapters/neon/database')
				await testNeonConnection(neonUrl)
				return { kind: 'ok' }
			}
		}
		const result = await commands.testConnection(info, editingId)
		if (result.status === 'ok' && result.data) {
			return { kind: 'ok', engine: await readEngineVersion(info) }
		}
		return {
			kind: 'failed',
			message:
				result.status === 'error' ? formatBackendError(result.error) : 'Connection failed'
		}
	} catch (error) {
		if (isDesktopOnlyError(error)) return { kind: 'desktop-only' }
		return {
			kind: 'failed',
			message: error instanceof Error ? error.message : 'Unexpected error'
		}
	}
}
