import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as planetscaleApi from '@studio/features/integrations/planetscale/planetscale-api'
import { PlanetscaleConnectFlow } from '@studio/features/integrations/planetscale/planetscale-connect-flow'
import * as supabaseApi from '@studio/features/integrations/supabase/supabase-api'
import { SupabaseConnectFlow } from '@studio/features/integrations/supabase/supabase-connect-flow'
import * as xataApi from '@studio/features/integrations/xata/xata-api'
import { XataConnectFlow } from '@studio/features/integrations/xata/xata-connect-flow'

vi.mock('@studio/features/integrations/planetscale/planetscale-api')
vi.mock('@studio/features/integrations/supabase/supabase-api')
vi.mock('@studio/features/integrations/xata/xata-api')
vi.mock('@studio/core/data-provider', () => ({ useIsTauri: () => true }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))

const planetscale = vi.mocked(planetscaleApi)
const supabase = vi.mocked(supabaseApi)
const xata = vi.mocked(xataApi)

const XATA_DATABASE = {
	workspaceId: 'ws-1',
	workspaceName: 'Acme',
	databaseName: 'orders',
	region: 'us-east-1',
	postgresEnabled: false
}

function supabaseProject(id: string) {
	return {
		id,
		name: `project-${id}`,
		region: 'eu-west-2',
		status: 'ACTIVE_HEALTHY',
		dbHost: `db.${id}.supabase.co`,
		dbVersion: '17'
	}
}

function deferred<Value>() {
	let resolve!: (value: Value) => void
	let reject!: (reason: Error) => void
	const promise = new Promise<Value>((onResolve, onReject) => {
		resolve = onResolve
		reject = onReject
	})
	return { promise, resolve, reject }
}

beforeEach(() => {
	vi.resetAllMocks()

	planetscale.isPlanetscaleConnected.mockResolvedValue(true)
	planetscale.getPlanetscaleAccount.mockResolvedValue([{ name: 'acme' }])
	planetscale.listPlanetscaleDatabases.mockResolvedValue([
		{ name: 'orders', defaultBranch: 'main' }
	])
	planetscale.listPlanetscaleBranches.mockResolvedValue([
		{ name: 'dev', production: false, isDefault: false },
		{ name: 'main', production: true, isDefault: true }
	])

	supabase.isSupabaseConnected.mockResolvedValue(true)
	supabase.getSupabaseAccount.mockResolvedValue([])
	supabase.listSupabaseProjects.mockResolvedValue([
		supabaseProject('one'),
		supabaseProject('two')
	])
	supabase.getSupabaseProjectPassword.mockResolvedValue(null)
	supabase.saveSupabaseProjectPassword.mockResolvedValue(undefined)
	supabase.buildSupabaseConnectionUrl.mockReturnValue('postgresql://example')

	xata.isXataConnected.mockResolvedValue(true)
	xata.getXataAccount.mockResolvedValue({})
	xata.listXataDatabases.mockResolvedValue([XATA_DATABASE])
})

describe('PlanetScale connect flow', () => {
	it('shows a branch error with Retry and preselects the default branch afterwards', async () => {
		const user = userEvent.setup()
		planetscale.listPlanetscaleBranches.mockRejectedValueOnce(new Error('Try again.'))
		render(<PlanetscaleConnectFlow onComplete={vi.fn()} />)

		await user.click(await screen.findByRole('button', { name: /orders/ }))
		expect(await screen.findByText('Try again.')).toBeInTheDocument()
		expect(screen.queryByText(/No branches found/)).not.toBeInTheDocument()

		await user.click(screen.getByRole('button', { name: 'Retry' }))
		expect(await screen.findByRole('button', { name: /main.*Default branch/ })).toHaveAttribute(
			'aria-pressed',
			'true'
		)
	})

	it('drops a password that arrives after going back to the databases', async () => {
		const user = userEvent.setup()
		const onComplete = vi.fn()
		const password = deferred<{ username: string; host: string; password: string }>()
		planetscale.createPlanetscalePassword.mockReturnValueOnce(password.promise)
		render(<PlanetscaleConnectFlow onComplete={onComplete} />)

		await user.click(await screen.findByRole('button', { name: /orders/ }))
		await user.click(await screen.findByRole('button', { name: /create planetscale/i }))
		await user.click(screen.getByRole('button', { name: 'Databases' }))
		await act(async () => {
			password.resolve({ username: 'user', host: 'example.com', password: 'secret' })
			await password.promise
		})

		expect(onComplete).not.toHaveBeenCalled()
	})
})

describe('Supabase connect flow', () => {
	it('keeps a typed password when the remembered one arrives late', async () => {
		const user = userEvent.setup()
		const remembered = deferred<string | null>()
		supabase.getSupabaseProjectPassword.mockReturnValueOnce(remembered.promise)
		render(<SupabaseConnectFlow onComplete={vi.fn()} />)

		await user.click(await screen.findByRole('button', { name: /project-one/ }))
		await user.type(screen.getByLabelText('Database password'), 'typed')
		await act(async () => {
			remembered.resolve('stored')
			await remembered.promise
		})

		expect(screen.getByLabelText('Database password')).toHaveValue('typed')
	})

	it('does not remember a password when the project changes while the host loads', async () => {
		const user = userEvent.setup()
		const onComplete = vi.fn()
		const host = deferred<string>()
		supabase.getSupabasePoolerHost.mockReturnValueOnce(host.promise)
		render(<SupabaseConnectFlow onComplete={onComplete} />)

		await user.click(await screen.findByRole('button', { name: /project-one/ }))
		await user.type(screen.getByLabelText('Database password'), 'typed')
		await user.click(screen.getByRole('button', { name: /create supabase/i }))
		await user.click(screen.getByRole('button', { name: /project-two/ }))
		await act(async () => {
			host.resolve('pooler.example.com')
			await host.promise
		})

		expect(supabase.saveSupabaseProjectPassword).not.toHaveBeenCalled()
		expect(onComplete).not.toHaveBeenCalled()
	})

	it('ignores a browser sign-in that fails after a token connected the account', async () => {
		const user = userEvent.setup()
		const signIn = deferred<void>()
		supabase.isSupabaseConnected.mockResolvedValue(false)
		supabase.connectSupabaseWithOauth.mockReturnValueOnce(signIn.promise)
		supabase.saveSupabaseToken.mockResolvedValue(undefined)
		render(<SupabaseConnectFlow onComplete={vi.fn()} />)

		await user.click(screen.getByRole('button', { name: 'Connect with Supabase' }))
		await user.click(screen.getByRole('button', { name: /personal access token/i }))
		await user.type(screen.getByLabelText('Personal access token'), 'sbp_1')
		await user.click(screen.getByRole('button', { name: 'Connect' }))
		expect(await screen.findByRole('button', { name: /project-one/ })).toBeInTheDocument()

		await act(async () => {
			signIn.reject(new Error('Sign-in timed out.'))
			await signIn.promise.catch(() => undefined)
		})
		expect(screen.queryByText('Sign-in timed out.')).not.toBeInTheDocument()
	})
})

describe('Xata connect flow', () => {
	it('replaces a failed list by the databases after Retry', async () => {
		const user = userEvent.setup()
		xata.listXataDatabases.mockRejectedValueOnce(new Error('Rate limited.'))
		render(<XataConnectFlow onComplete={vi.fn()} />)

		expect(await screen.findByText('Rate limited.')).toBeInTheDocument()
		await user.click(screen.getByRole('button', { name: 'Retry' }))
		expect(await screen.findByRole('button', { name: /orders/ })).toBeInTheDocument()
		expect(screen.queryByText('Rate limited.')).not.toBeInTheDocument()
	})

	it('enables Create once a refresh reports the Postgres endpoint', async () => {
		const user = userEvent.setup()
		render(<XataConnectFlow onComplete={vi.fn()} />)

		await user.click(await screen.findByRole('button', { name: /orders/ }))
		expect(screen.getByRole('button', { name: /create xata/i })).toBeDisabled()

		xata.listXataDatabases.mockResolvedValueOnce([{ ...XATA_DATABASE, postgresEnabled: true }])
		await user.click(screen.getByRole('button', { name: 'Refresh' }))
		await waitFor(() =>
			expect(screen.getByRole('button', { name: /create xata/i })).toBeEnabled()
		)
	})
})
