import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useOrmCockpit } from '@studio/features/orm-cockpit/components/use-orm-cockpit'
import { commands } from '@studio/lib/bindings'

const { getSchema, connections } = vi.hoisted(() => ({
	getSchema: vi.fn(),
	connections: [
		{ id: 'a', name: 'A', type: 'postgres' },
		{ id: 'b', name: 'B', type: 'postgres' }
	]
}))

vi.mock('@studio/core/data-provider', () => {
	const adapter = { getSchema }
	return { useAdapter: () => adapter, useConnections: () => ({ data: connections }) }
})

vi.mock('@studio/features/orm-cockpit/link/demo-project', () => ({
	isWebDemo: () => false,
	DEMO_PROJECT_FOLDER: ''
}))

vi.mock('@studio/features/orm-cockpit/link/link-api', () => ({
	linkProject: vi.fn(),
	resolveProjectDatabaseTarget: async () => null,
	detectProjectOrm: async (folder: string) => ({
		kind: 'linked',
		link: { orm: 'drizzle', schemaFiles: [], rootDir: folder }
	})
}))

function schemaOf(connectionId: string) {
	return {
		ok: true,
		data: {
			schemas: ['public'],
			unique_columns: [],
			tables: [
				{
					name: `table_${connectionId}`,
					schema: 'public',
					primary_key_columns: [],
					columns: []
				}
			]
		}
	}
}

describe('useOrmCockpit', () => {
	it('diffs the connection it names after a connection switch', async () => {
		getSchema.mockImplementation(async (connectionId: string) => schemaOf(connectionId))
		vi.spyOn(commands, 'setSetting').mockResolvedValue({ status: 'ok', data: null })
		vi.spyOn(commands, 'getSetting').mockImplementation(async (key) => {
			await new Promise((resolve) => setTimeout(resolve, 10))
			return { status: 'ok', data: `/projects/${key}` }
		})
		const { result, rerender } = renderHook(({ id }) => useOrmCockpit(id), {
			initialProps: { id: 'a' }
		})
		await waitFor(() => expect(result.current.phase).toBe('ready'))
		getSchema.mockClear()

		rerender({ id: 'b' })
		await waitFor(() => expect(result.current.liveIr?.tables[0].name).toBe('table_b'))
		await new Promise((resolve) => setTimeout(resolve, 50))

		expect(getSchema.mock.calls.map((call) => call[0])).not.toContain('a')
		expect(result.current.compareConnectionId).toBe('b')
		expect(result.current.liveIr?.tables[0].name).toBe('table_b')
	})
})
