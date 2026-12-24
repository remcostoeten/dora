import { describe, expect, it, vi } from 'vitest'
import type { Connection } from '../../types'
import { frontendToBackendDatabaseInfo } from '../../utils/mapping'
import { detect } from './detect'
import {
	createDialogStore,
	effectiveName,
	kindOfSource,
	type DialogDeps,
	type TestOutcome
} from './store'

function setup(options: { original?: Connection; outcome?: TestOutcome; tauri?: boolean } = {}) {
	const onSave = vi.fn()
	const testConnection = vi.fn(
		async (): Promise<TestOutcome> => options.outcome ?? { kind: 'ok' }
	)
	const deps = {
		current: {
			onSave,
			isTauri: () => options.tauri ?? true,
			testConnection
		} satisfies DialogDeps
	}
	const store = createDialogStore({ original: options.original ?? null, deps })
	return { store, onSave, testConnection, state: () => store.getState() }
}

const saved: Connection = {
	id: 'c1',
	name: 'shop',
	type: 'postgres',
	host: 'db',
	user: 'app',
	database: 'shop',
	createdAt: 1
}

function foundUrl(text: string) {
	const found = detect(text)
	if (!found) throw new Error('not detected')
	return found
}

describe('dialog store', () => {
	it('starts on PostgreSQL with the search focused, or on the saved engine when editing', () => {
		expect(setup().state()).toMatchObject({
			source: 'postgres',
			form: { host: 'localhost' },
			focusRequest: { target: 'omni' }
		})
		expect(setup({ original: { ...saved, type: 'mysql' } }).state()).toMatchObject({
			source: 'mysql',
			nameTouched: true
		})
	})

	it('prefills localhost for a server engine and focuses its first field', () => {
		const { state } = setup()
		state().chooseSource('mysql')
		expect(state().source).toBe('mysql')
		expect(state().form.host).toBe('localhost')
		expect(state().focusRequest?.target).toBe('host')
	})

	it('fills the form from a pasted URL and asks for the missing password', () => {
		const { state } = setup()
		const applied = state().applyDetection(
			foundUrl('postgres://app@ep-1.us-east-2.aws.neon.tech/shop?sslmode=require')
		)
		expect(applied).toBe(true)
		expect(state()).toMatchObject({
			source: 'postgres',
			via: 'Neon'
		})
		expect(state().form).toMatchObject({
			host: 'ep-1.us-east-2.aws.neon.tech',
			user: 'app',
			database: 'shop',
			sslMode: 'require'
		})
		expect(state().focusRequest?.target).toBe('password')
		expect(effectiveName(state())).toBe('shop (Neon)')
	})

	it('focuses the token after a libSQL URL without one', () => {
		const { state } = setup()
		state().applyDetection(foundUrl('libsql://shop-edge.turso.io'))
		expect(state()).toMatchObject({
			source: 'libsql',
			form: expect.objectContaining({ url: 'libsql://shop-edge.turso.io' })
		})
		expect(state().focusRequest?.target).toBe('token')
	})

	it('keeps the port and extra parameters of a libSQL URL but not its token', () => {
		const { state } = setup()
		state().applyDetection(foundUrl('libsql://127.0.0.1:8081/?tls=0&authToken=secret'))
		expect(state().form).toMatchObject({
			url: 'libsql://127.0.0.1:8081?tls=0',
			token: 'secret'
		})
	})

	it('saves a pasted URL with the TLS mode and parameters it came with', async () => {
		const url =
			'postgres://app:pw@db.acme.io/shop?sslmode=verify-full&options=-c%20search_path%3Dapp'
		const { state, onSave } = setup()
		state().applyDetection(foundUrl(url))
		expect(state().form).toMatchObject({ useString: false, host: 'db.acme.io' })
		await state().saveAnyway()
		const saved = onSave.mock.calls[0][0]
		expect(frontendToBackendDatabaseInfo({ ...saved, id: 'x', createdAt: 0 })).toMatchObject({
			Postgres: { connection_string: url }
		})
	})

	it.each([
		'mysql://u:p@db.acme.io/shop?require_ssl=true',
		'postgres://u:p@db.acme.io/shop?sslmode=verify-ca',
		'sqlserver://sa:pw@db.acme.io/shop?encrypt=false',
		'postgresql://u:p@db.acme.io:26257/shop?sslmode=require&simple_query=true'
	])('keeps %s as a connection string', async (url) => {
		const { state, onSave } = setup()
		state().applyDetection(foundUrl(url))
		await state().saveAnyway()
		const saved = onSave.mock.calls[0][0]
		expect(
			JSON.stringify(frontendToBackendDatabaseInfo({ ...saved, id: 'x', createdAt: 0 }))
		).toContain(url)
	})

	it('still requires TLS for a provider that needs it when the URL does not say so', () => {
		const { state } = setup()
		state().applyDetection(foundUrl('mysql://u:p@aws.connect.psdb.cloud/shop?charset=utf8mb4'))
		expect(state().form).toMatchObject({
			sslMode: 'require',
			connStr: 'mysql://u:p@aws.connect.psdb.cloud/shop?charset=utf8mb4&sslmode=require'
		})
	})

	it('keeps the parameters when the same engine is picked again or Fields is only visited', () => {
		const url = 'postgres://app:pw@db.acme.io/shop?sslmode=verify-full&application_name=dora'
		const { state } = setup()
		state().applyDetection(foundUrl(url))
		state().focusSearch()
		state().chooseSource('postgres')
		expect(state().form.connStr).toBe(url)
		state().setUseString(false)
		state().setUseString(true)
		expect(state().form.connStr).toBe(url)
	})

	it('points a pasted Fly.io URL at the local proxy without dropping its parameters', () => {
		const { state } = setup()
		state().applyDetection(
			foundUrl('postgres://u:p@acme-db.fly.dev/shop?sslmode=verify-full&application_name=x')
		)
		state().switchToFlyProxy()
		expect(state().form).toMatchObject({ host: 'localhost', port: '5432' })
		state().setUseString(true)
		expect(state().form.connStr).toBe('postgresql://u:p@localhost:5432/shop?application_name=x')
	})

	it('keeps a typed name when a URL is pasted over the details', () => {
		const { state } = setup()
		state().chooseSource('postgres')
		state().setName('Production')
		state().applyDetection(foundUrl('postgres://u:p@db.acme.io/shop'))
		expect(effectiveName(state())).toBe('Production')
	})

	it('fills the URL or the fields, whichever is switched on', () => {
		const url = 'postgres://app:pw@db.acme.io/shop'
		const { state } = setup()
		state().applyDetection(foundUrl(url))
		expect(state().form).toMatchObject({ useString: false, host: 'db.acme.io', user: 'app' })
		state().setUseString(true)
		state().applyDetection(foundUrl('mysql://root:pw@db.acme.io/orders'))
		expect(state()).toMatchObject({
			source: 'mysql',
			form: { useString: true, connStr: 'mysql://root:pw@db.acme.io/orders' }
		})
	})

	it('replaces the details of a saved connection only with the same engine', () => {
		const { state } = setup({ original: saved })
		expect(state().applyDetection(foundUrl('mysql://root:pw@db.acme.io/orders'))).toBe(false)
		expect(state().form.host).toBe('db')
		expect(state().applyDetection(foundUrl('postgres://u:pw@db.acme.io/orders'))).toBe(true)
		expect(state()).toMatchObject({ source: 'postgres', name: 'shop', detailsDirty: true })
		expect(state().form).toMatchObject({ host: 'db.acme.io', database: 'orders' })
	})

	it('tests on the first step and connects on the next one', async () => {
		const { state, onSave, testConnection } = setup()
		state().applyDetection(foundUrl('postgres://u:pw@db.acme.io/shop'))
		await state().advance()
		expect(testConnection).toHaveBeenCalledOnce()
		expect(onSave).not.toHaveBeenCalled()
		await state().advance()
		expect(testConnection).toHaveBeenCalledOnce()
		expect(onSave).toHaveBeenCalledOnce()
	})

	it('stays on the test step after a failed test or a later edit', async () => {
		const failing = setup({ outcome: { kind: 'failed', message: 'no' } })
		await failing.state().advance()
		await failing.state().advance()
		expect(failing.testConnection).toHaveBeenCalledTimes(2)
		expect(failing.onSave).not.toHaveBeenCalled()

		const edited = setup()
		await edited.state().advance()
		edited.state().setField('host', 'other')
		await edited.state().advance()
		expect(edited.testConnection).toHaveBeenCalledTimes(2)
		expect(edited.onSave).not.toHaveBeenCalled()
	})

	it('connects without a test, but not with missing details', async () => {
		const { state, onSave, testConnection } = setup()
		state().setField('host', '')
		await state().connectNow()
		expect(state().errors.host).toBe('Host is required.')
		expect(onSave).not.toHaveBeenCalled()
		state().setField('host', 'db.acme.io')
		await state().connectNow()
		expect(onSave).toHaveBeenCalledOnce()
		expect(testConnection).not.toHaveBeenCalled()
	})

	it('refuses detections it cannot apply', () => {
		const { state } = setup()
		expect(state().applyDetection({ kind: 'datafile', path: './a.csv' })).toBe(false)
		expect(state().form).toMatchObject({ host: 'localhost', path: '' })
	})

	it('keeps what was typed for a source while another one is open', () => {
		const { state } = setup()
		state().setField('host', 'db.acme.io')
		state().setField('password', 'secret')
		state().chooseSource('neon')
		state().chooseSource('sqlite')
		state().setField('path', '/tmp/app.db')
		state().chooseSource('postgres')
		expect(state().form).toMatchObject({ host: 'db.acme.io', password: 'secret', path: '' })
		state().chooseSource('sqlite')
		expect(state().form.path).toBe('/tmp/app.db')
	})

	it('drops the result of a test that was running when another source was chosen', async () => {
		const { state } = setup()
		const running = state().runTest()
		state().chooseSource('mysql')
		expect(await running).toBe(false)
		expect(state().test.name).toBe('idle')
	})

	it.each(['disable', 'verify-full'] as const)(
		'saves sslmode=%s from the fields and keeps it when switching to the URL',
		async (sslMode) => {
			const { state, onSave } = setup()
			state().setField('host', 'db.acme.io')
			state().setField('sslMode', sslMode)
			await state().saveAnyway()
			const draft = onSave.mock.calls[0][0]
			expect(
				JSON.stringify(frontendToBackendDatabaseInfo({ ...draft, id: 'x', createdAt: 0 }))
			).toContain(`sslmode=${sslMode}`)

			state().setUseString(true)
			expect(state().form.connStr).toContain(`sslmode=${sslMode}`)
		}
	)

	it('changes only the TLS setting of a connection URL', () => {
		const { state } = setup()
		state().setUseString(true)
		state().setField(
			'connStr',
			'postgres://u:p@db.acme.io/shop?ssl=true&options=-c%20search_path%3Dapp'
		)
		expect(state().form.sslMode).toBe('require')
		state().setField('sslMode', 'verify-full')
		expect(state().form.connStr).toBe(
			'postgres://u:p@db.acme.io/shop?options=-c%20search_path%3Dapp&sslmode=verify-full'
		)
		state().setField('sslMode', 'prefer')
		expect(state().form.connStr).toBe(
			'postgres://u:p@db.acme.io/shop?options=-c%20search_path%3Dapp'
		)
	})

	it('shows every error and asks to focus the first one when saving an empty form', async () => {
		const { state, onSave } = setup()
		state().chooseSource('postgres')
		state().setField('host', '')
		await state().save()
		expect(state().errors).toMatchObject({
			host: 'Host is required.',
			name: 'Give the connection a name.'
		})
		expect(state().alert).toBe('Fix 2 fields before saving: Host, Name.')
		expect(state().focusRequest?.target).toBe('host')
		expect(onSave).not.toHaveBeenCalled()
	})

	it('clears an error and the alert when its field is edited', async () => {
		const { state } = setup()
		state().chooseSource('postgres')
		state().setField('host', '')
		await state().save()
		state().setField('host', 'db')
		state().setName('shop')
		expect(state().errors).toEqual({})
		expect(state().alert).toBeNull()
	})

	it('asks before saving an untested connection, then saves on confirmation', async () => {
		const { state, onSave } = setup()
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		await state().save()
		expect(state().confirmSave).toBe(true)
		expect(onSave).not.toHaveBeenCalled()

		await state().saveAnyway()
		expect(onSave).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'postgres', host: 'db.acme.io', name: 'postgres@db' })
		)
		expect(state().saving).toBe(false)
		expect(state().confirmSave).toBe(false)
	})

	it('saves straight away after a passing test and marks the test stale on edits', async () => {
		const { state, onSave, testConnection } = setup()
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		expect(await state().runTest()).toBe(true)
		expect(state().test.name).toBe('success')
		expect(testConnection).toHaveBeenCalledOnce()

		await state().save()
		expect(onSave).toHaveBeenCalledOnce()

		state().setField('database', 'other')
		expect(state().testStale).toBe(true)
		await state().save()
		expect(state().confirmSave).toBe(true)
	})

	it('tests, then saves, from the confirmation bar', async () => {
		const { state, onSave } = setup()
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		await state().save()
		await state().testAndSave()
		expect(onSave).toHaveBeenCalledOnce()
	})

	it('keeps the failure message and does not save after a failed test and save', async () => {
		const { state, onSave } = setup({
			outcome: { kind: 'failed', message: 'password authentication failed' }
		})
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		await state().save()
		await state().testAndSave()
		expect(state().test).toEqual({ name: 'error', message: 'password authentication failed' })
		expect(onSave).not.toHaveBeenCalled()
	})

	it('reports desktop-only instead of testing outside the app', async () => {
		const { state, testConnection } = setup({ tauri: false })
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		expect(await state().runTest()).toBe(false)
		expect(state().test.name).toBe('desktop-only')
		expect(testConnection).not.toHaveBeenCalled()
	})

	it('tests a Neon database outside the app, but not through an SSH tunnel', async () => {
		const { state, testConnection } = setup({ tauri: false })
		state().chooseSource('postgres')
		state().setField('useString', true)
		state().setField('connStr', 'postgres://app:pw@ep-1.eu-central-1.aws.neon.tech/shop')
		await state().advance()
		expect(testConnection).toHaveBeenCalledTimes(1)
		expect(state().test.name).toBe('success')
		state().setField('sshOn', true)
		expect(await state().runTest()).toBe(false)
		expect(testConnection).toHaveBeenCalledTimes(1)
	})

	it('refuses to save what the web version cannot open, but allows a rename', async () => {
		const { state, onSave } = setup({ tauri: false })
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		for (const attempt of [state().advance, state().save, state().connectNow]) {
			await attempt()
			expect(state().alert).toMatch(/only open Neon/)
			expect(state().confirmSave).toBe(false)
		}
		expect(onSave).not.toHaveBeenCalled()

		const rename = setup({ tauri: false, original: saved })
		rename.state().setName('renamed')
		await rename.state().save()
		expect(rename.onSave).toHaveBeenCalledOnce()
	})

	it('ignores the result of a test that a later edit cancelled', async () => {
		let release: (outcome: TestOutcome) => void = () => {}
		const onSave = vi.fn()
		const testConnection = vi.fn(
			() =>
				new Promise<TestOutcome>((resolve) => {
					release = resolve
				})
		)
		const store = createDialogStore({
			original: null,
			deps: { current: { onSave, isTauri: () => true, testConnection } }
		})
		store.getState().chooseSource('postgres')
		store.getState().setField('host', 'db.acme.io')
		const running = store.getState().runTest()
		store.getState().setField('host', 'changed')
		release({ kind: 'ok' })
		await running
		expect(store.getState().test.name).toBe('idle')
		expect(store.getState().testStale).toBe(true)
	})

	it('saves an unchanged saved connection without asking for a test', async () => {
		const { state, onSave } = setup({ original: saved })
		await state().save()
		expect(onSave).toHaveBeenCalledOnce()
		expect(state().confirmSave).toBe(false)
	})

	it('asks for a test once the saved details change, but not for a rename', async () => {
		const rename = setup({ original: saved })
		rename.state().setName('renamed')
		await rename.state().save()
		expect(rename.onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'renamed' }))

		const changed = setup({ original: saved })
		changed.state().setField('host', 'other')
		await changed.state().save()
		expect(changed.state().confirmSave).toBe(true)
	})

	it('converts between fields and connection string without losing details', () => {
		const { state } = setup()
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		state().setField('user', 'app')
		state().setField('database', 'shop')
		state().setUseString(true)
		expect(state().form.connStr).toContain('app@db.acme.io')

		state().setField('connStr', 'postgresql://other:pw@elsewhere.io:5433/analytics')
		state().setUseString(false)
		expect(state().form).toMatchObject({
			host: 'elsewhere.io',
			port: '5433',
			user: 'other',
			database: 'analytics'
		})
	})

	it('does not invent an address for a connection whose details are unreadable', () => {
		const { state } = setup({ original: { ...saved, host: '', url: '' } })
		state().setUseString(true)
		expect(state().form.connStr).toBe('')
		state().setUseString(false)
		expect(state().form.host).toBe('')
	})

	it('switches engine and provider when a different URL is typed into the string field', () => {
		const { state } = setup()
		state().chooseSource('postgres')
		state().setUseString(true)
		state().setField('connStr', 'mysql://u:p@aws.connect.psdb.cloud/orders')
		expect(state()).toMatchObject({ source: 'mysql', via: 'PlanetScale' })
	})

	it('points a Fly.io host at the local proxy', () => {
		const { state } = setup()
		state().chooseSource('postgres')
		state().setField('host', 'acme-db.fly.dev')
		state().switchToFlyProxy()
		expect(state().form).toMatchObject({
			host: 'localhost',
			port: '5432',
			sslMode: 'prefer'
		})
		expect(state().via).toBe('fly proxy')
	})

	it('keeps a typed name over the suggestion', () => {
		const { state } = setup()
		state().chooseSource('postgres')
		state().setField('host', 'db.acme.io')
		expect(effectiveName(state())).toBe('postgres@db')
		state().setName('Production')
		state().setField('host', 'other.io')
		expect(effectiveName(state())).toBe('Production')
	})
})

describe('kindOfSource', () => {
	it('classifies sources and managed saved connections', () => {
		expect(kindOfSource('postgres', null)).toBe('server')
		expect(kindOfSource('sqlite', null)).toBe('file')
		expect(kindOfSource('libsql', null)).toBe('libsql')
		expect(kindOfSource('neon', null)).toBe('provider')
		expect(kindOfSource('d1', { ...saved, type: 'd1' })).toBe('managed')
		expect(kindOfSource('duckdb', { ...saved, type: 'duckdb', fileSources: ['/a.csv'] })).toBe(
			'managed'
		)
	})
})
