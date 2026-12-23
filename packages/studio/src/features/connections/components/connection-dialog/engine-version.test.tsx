import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { commands } from '@studio/lib/bindings'
import { readEngineVersion, runConnectionTest } from './run-connection-test'
import { ConnectionDialogFooter } from './dialog-footer'
import { createDialogStore, type DialogDeps } from './store'
import { DialogStoreProvider } from './store-context'

vi.mock('@studio/core/data-provider', () => ({
	useIsTauri: () => true
}))

vi.mock('@studio/lib/bindings', () => ({
	commands: {
		testConnection: vi.fn(async () => ({ status: 'ok', data: true })),
		getEngineVersion: vi.fn(async () => ({ status: 'ok', data: 'SQLite 3.45.1' }))
	}
}))

function storeWith(engine: string | null) {
	const deps = {
		current: {
			onSave: vi.fn(),
			isTauri: () => true,
			testConnection: vi.fn(async () => ({ kind: 'ok' as const, engine }))
		} satisfies DialogDeps
	}
	const store = createDialogStore({ original: null, deps })
	store.getState().chooseSource('postgres')
	store.getState().setField('host', 'db.acme.io')
	return store
}

describe('engine version after a connection test', () => {
	it('shows the SQLite version next to the connect time', async () => {
		const store = storeWith('SQLite 3.45.1')
		render(
			<DialogStoreProvider value={store}>
				<ConnectionDialogFooter onCancel={vi.fn()} />
			</DialogStoreProvider>
		)

		await store.getState().runTest()

		expect(await screen.findByText(/Connected in \d+ ms · SQLite 3\.45\.1/)).toBeInTheDocument()
	})

	it('shows only the connect time when the engine has no version line', async () => {
		const store = storeWith(null)
		render(
			<DialogStoreProvider value={store}>
				<ConnectionDialogFooter onCancel={vi.fn()} />
			</DialogStoreProvider>
		)

		await store.getState().runTest()

		expect(await screen.findByText(/^Connected in \d+ ms$/)).toBeInTheDocument()
	})

	it('reads the version for SQLite and libSQL connections only', async () => {
		expect(await readEngineVersion({ SQLite: { db_path: '/tmp/app.db' } })).toBe(
			'SQLite 3.45.1'
		)
		vi.mocked(commands.getEngineVersion).mockClear()

		expect(
			await readEngineVersion({
				Postgres: { connection_string: 'postgres://db/app', ssh_config: null }
			})
		).toBeNull()
		expect(commands.getEngineVersion).not.toHaveBeenCalled()
	})

	it('passes the version through a passing SQLite test', async () => {
		const outcome = await runConnectionTest(
			{ name: 'app', type: 'sqlite', url: '/tmp/app.db' } as Parameters<
				typeof runConnectionTest
			>[0],
			null
		)

		expect(outcome).toEqual({ kind: 'ok', engine: 'SQLite 3.45.1' })
	})
})
