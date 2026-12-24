import type { ConnectionInfo } from '@studio/lib/bindings'
import type { NeonDatabase } from './database'

export type NeonConnection = {
	info: ConnectionInfo
	db: NeonDatabase
	/** False when the browser blocks storage, so a reload forgets the connection. */
	isSaved: boolean
}

export const neonConnections = new Map<string, NeonConnection>()

const ID_PREFIX = 'neon-'

/**
 * @name createNeonConnectionId
 * @description Creates an id that stays recognizable as a Neon connection after the connection itself is gone.
 * @example
 * const id = createNeonConnectionId()
 */
export function createNeonConnectionId(): string {
	return ID_PREFIX + crypto.randomUUID()
}

/**
 * @name isNeonConnectionId
 * @description Whether an id belongs to a Neon connection, open or forgotten, so a stale id never lands on demo data.
 * @example
 * if (isNeonConnectionId(connectionId)) openNeon(connectionId)
 */
export function isNeonConnectionId(connectionId: string): boolean {
	return connectionId.startsWith(ID_PREFIX)
}
