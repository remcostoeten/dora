import { describe, expect, it } from 'vitest'
import type { DatabaseInfo } from '@studio/lib/bindings'
import { createDemoAdapter } from '../demo'
import { directNeonUrl, neonUrlOf } from './neon-url'

const NEON_URL = 'postgresql://app:hunter2@ep-one-pooler.eu-central-1.aws.neon.tech/shop'

function postgres(url: string): DatabaseInfo {
	return { Postgres: { connection_string: url, ssh_config: null } }
}

describe('Neon connections in the browser', () => {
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
