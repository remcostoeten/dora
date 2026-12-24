import { beforeEach, describe, expect, it } from 'vitest'
import type { ConnectionInfo, DatabaseInfo } from '@studio/lib/bindings'
import { createDemoAdapter } from '../demo'
import { forgetStoredCredentials } from '../mock'
import { createPgliteAdapter } from '../pglite/adapter'
import { createNeonAdapter } from './adapter'
import {
	createConnectionKey,
	sealConnection,
	unsealConnection,
	type ConnectionVault
} from './connection-vault'
import { neonConnections } from './connections'
import { directNeonUrl, neonUrlOf } from './neon-url'

const NEON_URL = 'postgresql://app:hunter2@ep-one-pooler.eu-central-1.aws.neon.tech/shop'

function postgres(url: string): DatabaseInfo {
	return { Postgres: { connection_string: url, ssh_config: null } }
}

function memoryVault(): ConnectionVault {
	const saved = new Map<string, ConnectionInfo>()
	return {
		load: async () => [...saved.values()],
		save: async (info) => void saved.set(info.id, info),
		remove: async (id) => void saved.delete(id)
	}
}

const blockedVault: ConnectionVault = {
	load: async () => Promise.reject(new Error('blocked')),
	save: async () => Promise.reject(new Error('blocked')),
	remove: async () => Promise.reject(new Error('blocked'))
}

function reload(vault: ConnectionVault) {
	neonConnections.clear()
	return createNeonAdapter(createPgliteAdapter(), vault)
}

async function listed(adapter: ReturnType<typeof reload>) {
	const result = await adapter.bootstrap()
	if (!result.ok) throw new Error(result.error)
	return result.data.connections
}

beforeEach(() => neonConnections.clear())

describe('Neon connections in the browser', () => {
	it('lists only databases that really run on a first visit', async () => {
		const connections = await listed(reload(memoryVault()))
		expect(connections.map(({ id }) => id)).toEqual([
			'demo-ecommerce-001',
			'demo-analytics-003',
			'demo-hr-004'
		])
	})

	it('brings a connection back after a reload, with later changes, until it is deleted', async () => {
		const vault = memoryVault()
		const added = await reload(vault).addConnection('Shop', postgres(NEON_URL))
		if (!added.ok) throw new Error(added.error)
		const { id } = added.data

		const second = reload(vault)
		expect(await listed(second)).toContainEqual(expect.objectContaining({ id, url: NEON_URL }))
		await second.updateConnection(id, 'Webshop', postgres(NEON_URL))

		const third = reload(vault)
		expect(await listed(third)).toContainEqual(expect.objectContaining({ id, name: 'Webshop' }))
		await third.removeConnection(id)
		expect((await listed(reload(vault))).map((connection) => connection.id)).not.toContain(id)
	})

	it('still opens a connection when the browser blocks storage', async () => {
		const adapter = reload(blockedVault)
		const added = await adapter.addConnection('Shop', postgres(NEON_URL))
		if (!added.ok) throw new Error(added.error)
		expect(neonConnections.get(added.data.id)?.isSaved).toBe(false)
		expect((await listed(adapter)).map(({ id }) => id)).toContain(added.data.id)
		expect(await adapter.removeConnection(added.data.id)).toMatchObject({ ok: true })
	})

	it('refuses and never stores a database the browser cannot open', async () => {
		const adapter = reload(memoryVault())
		const other = postgres('postgresql://app:hunter2@db.example.com/shop')
		expect(await adapter.addConnection('Other', other)).toMatchObject({ ok: false })
		expect(await adapter.updateConnection('demo-ecommerce-001', 'Mine', other)).toMatchObject({
			ok: false
		})
		expect(JSON.stringify({ ...localStorage })).not.toContain('hunter2')
	})

	it('drops credentials that older versions stored in plain text', () => {
		const old = { database_type: postgres(NEON_URL) } as ConnectionInfo
		const kept = forgetStoredCredentials([
			{ ...old, id: 'mock-conn-1' },
			{ ...old, id: 'demo-hr-004', name: 'Renamed' }
		])
		expect(kept).toEqual([expect.objectContaining({ id: 'demo-hr-004', name: 'Renamed' })])
		expect(JSON.stringify(kept)).not.toContain('hunter2')
	})

	it('seals a connection so only the same key and id open it', async () => {
		const info = { id: 'neon-1', database_type: postgres(NEON_URL) } as ConnectionInfo
		const key = await createConnectionKey()
		const sealed = await sealConnection(key, info)

		expect(key.extractable).toBe(false)
		expect(new TextDecoder().decode(sealed.data)).not.toContain('hunter2')
		expect(await unsealConnection(key, sealed)).toEqual(info)
		await expect(unsealConnection(key, { ...sealed, id: 'neon-2' })).rejects.toThrow()
		await expect(unsealConnection(await createConnectionKey(), sealed)).rejects.toThrow()
	})

	it('keeps the password out of browser storage', async () => {
		const adapter = createDemoAdapter()
		const added = await adapter.addConnection('Shop', postgres(NEON_URL))
		if (!added.ok) throw new Error(added.error)

		const connections = await adapter.getConnections()
		expect(connections.ok && connections.data.map(({ id }) => id)).toContain(added.data.id)
		expect(JSON.stringify({ ...localStorage })).not.toContain('hunter2')
		expect(JSON.stringify({ ...sessionStorage })).not.toContain('hunter2')
	})

	it('never answers with demo data once the connection is gone', async () => {
		const adapter = createDemoAdapter()
		const added = await adapter.addConnection('Shop', postgres(NEON_URL))
		if (!added.ok) throw new Error(added.error)
		await adapter.removeConnection(added.data.id)

		const { id } = added.data
		expect(await adapter.fetchTableData(id, 'products', 0, 50)).toMatchObject({ ok: false })
		expect(await adapter.getSchema(id)).toMatchObject({ ok: false })
		expect(await adapter.executeQuery(id, 'SELECT * FROM products')).toMatchObject({
			ok: false
		})
	})

	it('only treats Neon hosts as reachable, and skips their pooler', () => {
		expect(neonUrlOf(postgres(NEON_URL))).toBe(NEON_URL)
		expect(neonUrlOf(postgres('postgres://a:b@neon.tech.evil.com/x'))).toBeNull()
		expect(new URL(directNeonUrl(NEON_URL)).hostname).toBe('ep-one.eu-central-1.aws.neon.tech')
	})
})
