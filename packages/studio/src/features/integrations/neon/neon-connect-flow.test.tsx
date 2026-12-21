import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NeonConnectFlow } from './neon-connect-flow'

const neonApiMocks = vi.hoisted(() => ({
	isNeonConnected: vi.fn(),
	saveNeonToken: vi.fn(),
	getNeonAccount: vi.fn(),
	listNeonOrganizations: vi.fn(),
	listNeonProjects: vi.fn(),
	listNeonBranches: vi.fn(),
	listNeonBranchDatabases: vi.fn(),
	listNeonBranchRoles: vi.fn(),
	createNeonConnectionUri: vi.fn(),
	disconnectNeon: vi.fn()
}))

vi.mock('./neon-api', () => neonApiMocks)

vi.mock('@studio/core/data-provider', () => ({
	useIsTauri: () => true
}))

vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn()
}))

describe('NeonConnectFlow', function () {
	beforeEach(function () {
		vi.clearAllMocks()
		neonApiMocks.isNeonConnected.mockResolvedValue(true)
		neonApiMocks.getNeonAccount.mockResolvedValue({
			email: 'dev@example.com',
			name: 'Dev'
		})
		neonApiMocks.listNeonOrganizations.mockResolvedValue({
			requiresOrgId: true,
			organizations: [
				{ id: 'org-1', name: 'Personal' },
				{ id: 'org-2', name: 'Acme Corp' }
			]
		})
		neonApiMocks.listNeonProjects.mockImplementation(async (orgId: string | null) => {
			if (orgId === 'org-2') {
				return {
					unavailableProjectIds: [],
					projects: [{ id: 'proj-acme', name: 'acme-prod', regionId: 'aws-eu-central-1' }]
				}
			}
			return {
				unavailableProjectIds: [],
				projects: [{ id: 'proj-1', name: 'my-app', regionId: 'aws-us-east-2' }]
			}
		})
		neonApiMocks.listNeonBranches.mockResolvedValue([
			{ id: 'br-main', name: 'main', isDefault: true },
			{ id: 'br-prev', name: 'preview/pr-42', isDefault: false }
		])
		neonApiMocks.listNeonBranchDatabases.mockImplementation(
			async (_projectId: string, branchId: string) => {
				if (branchId === 'br-prev') {
					return [{ name: 'preview_db', ownerName: 'preview_role' }]
				}
				return [{ name: 'neondb', ownerName: 'neondb_owner' }]
			}
		)
		neonApiMocks.listNeonBranchRoles.mockImplementation(
			async (_projectId: string, branchId: string) => {
				if (branchId === 'br-prev') {
					return [
						{ name: 'preview_role', protected: false },
						{ name: 'readonly_user', protected: false }
					]
				}
				return [{ name: 'neondb_owner', protected: false }]
			}
		)
		neonApiMocks.createNeonConnectionUri.mockResolvedValue(
			'postgresql://readonly_user:secret@ep-1.neon.tech/preview_db?sslmode=require'
		)
	})

	it('locks the role and mode and drops a URI after a branch change', async () => {
		const user = userEvent.setup()
		const onComplete = vi.fn()
		let resolveUri!: (uri: string) => void
		const uri = new Promise<string>((resolve) => {
			resolveUri = resolve
		})
		neonApiMocks.createNeonConnectionUri.mockReturnValueOnce(uri)
		render(<NeonConnectFlow onComplete={onComplete} />)
		await user.click(await screen.findByRole('button', { name: /my-app/i }))
		const create = screen.getByRole('button', { name: /create neon connection/i })
		await waitFor(() => expect(create).toBeEnabled())
		await user.click(create)
		expect(screen.getByRole('button', { name: /neondb_owner/ })).toBeDisabled()
		expect(screen.getByRole('button', { name: /direct/i })).toBeDisabled()
		await user.click(screen.getByRole('button', { name: /preview\/pr-42/i }))
		await act(async () => {
			resolveUri('postgresql://owner@example.com/neondb')
			await uri
		})
		expect(onComplete).not.toHaveBeenCalled()
	})

	it('keeps the chosen role when the selected database is clicked again', async () => {
		const user = userEvent.setup()
		neonApiMocks.listNeonBranchRoles.mockResolvedValueOnce([
			{ name: 'neondb_owner', protected: false },
			{ name: 'readonly_user', protected: false }
		])
		render(<NeonConnectFlow onComplete={vi.fn()} />)
		await user.click(await screen.findByRole('button', { name: /my-app/i }))
		await user.click(await screen.findByRole('button', { name: 'readonly_user' }))
		await user.click(screen.getByRole('button', { name: 'neondb' }))
		expect(screen.getByRole('button', { name: 'readonly_user' })).toHaveAttribute(
			'aria-pressed',
			'true'
		)
	})

	it('picks the owner role after a failed database list is retried', async () => {
		const user = userEvent.setup()
		neonApiMocks.listNeonBranchDatabases.mockRejectedValueOnce(new Error('Try again.'))
		neonApiMocks.listNeonBranchRoles.mockResolvedValueOnce([
			{ name: 'readonly_user', protected: false },
			{ name: 'neondb_owner', protected: false }
		])
		render(<NeonConnectFlow onComplete={vi.fn()} />)
		await user.click(await screen.findByRole('button', { name: /my-app/i }))
		await screen.findByRole('button', { name: 'readonly_user' })
		await user.click(await screen.findByRole('button', { name: 'Retry' }))
		await waitFor(() =>
			expect(screen.getByRole('button', { name: /neondb_owner/ })).toHaveAttribute(
				'aria-pressed',
				'true'
			)
		)
	})

	it('keeps personal keys without organizations out of project discovery', async () => {
		neonApiMocks.listNeonOrganizations.mockResolvedValueOnce({
			requiresOrgId: true,
			organizations: []
		})
		render(<NeonConnectFlow onComplete={vi.fn()} />)
		expect(await screen.findByText(/No organizations found/)).toBeInTheDocument()
		expect(neonApiMocks.listNeonProjects).not.toHaveBeenCalled()
	})

	it('walks org -> project -> preview branch -> branch database & role -> direct mode', async function () {
		const user = userEvent.setup()
		const onComplete = vi.fn()
		render(<NeonConnectFlow onComplete={onComplete} />)

		// Org 1 loads its project by passing org_id
		expect(await screen.findByText('my-app')).toBeInTheDocument()
		expect(neonApiMocks.listNeonProjects).toHaveBeenCalledWith('org-1')

		// Pick project -> loads branches -> switch to preview branch
		await user.click(screen.getByRole('button', { name: /my-app/i }))
		const previewBranchBtn = await screen.findByRole('button', { name: /preview\/pr-42/i })
		await user.click(previewBranchBtn)

		// Preview branch fetches its own databases and roles
		expect(await screen.findByRole('button', { name: 'preview_db' })).toBeInTheDocument()
		const readonlyRoleBtn = await screen.findByRole('button', { name: 'readonly_user' })
		await user.click(readonlyRoleBtn)

		// Choose Direct mode
		await user.click(screen.getByRole('button', { name: /direct/i }))

		const createButton = screen.getByRole('button', { name: /create neon connection/i })
		expect(createButton).toBeEnabled()
		await user.click(createButton)

		await waitFor(function () {
			expect(neonApiMocks.createNeonConnectionUri).toHaveBeenCalledWith({
				projectId: 'proj-1',
				branchId: 'br-prev',
				databaseName: 'preview_db',
				roleName: 'readonly_user',
				pooled: false
			})
		})
		expect(onComplete).toHaveBeenCalledWith({
			name: 'my-app · preview/pr-42 (readonly_user)',
			type: 'postgres',
			url: 'postgresql://readonly_user:secret@ep-1.neon.tech/preview_db?sslmode=require',
			poolerMode: false,
			status: 'idle'
		})
	})

	it('shows branch errors with Retry and disables Create until branches succeed', async function () {
		const user = userEvent.setup()
		neonApiMocks.listNeonBranches
			.mockRejectedValueOnce(
				new Error('Neon rate limit reached. Wait 5 seconds and try again.')
			)
			.mockResolvedValueOnce([{ id: 'br-main', name: 'main', isDefault: true }])

		render(<NeonConnectFlow onComplete={vi.fn()} />)

		await user.click(await screen.findByRole('button', { name: /my-app/i }))

		expect(
			await screen.findByText('Neon rate limit reached. Wait 5 seconds and try again.')
		).toBeInTheDocument()
		expect(screen.getByRole('button', { name: /create neon connection/i })).toBeDisabled()

		await user.click(screen.getByRole('button', { name: 'Retry' }))

		await waitFor(function () {
			expect(screen.getByRole('button', { name: /create neon connection/i })).toBeEnabled()
		})
	})

	it('disables Create and shows per-step Retry when branch roles fail', async function () {
		const user = userEvent.setup()
		neonApiMocks.listNeonBranchRoles
			.mockRejectedValueOnce(
				new Error(
					'This Neon compute is waking up or busy with another operation. Wait a few seconds and try again.'
				)
			)
			.mockResolvedValueOnce([{ name: 'neondb_owner', protected: false }])

		render(<NeonConnectFlow onComplete={vi.fn()} />)

		await user.click(await screen.findByRole('button', { name: /my-app/i }))

		expect(
			await screen.findByText(/This Neon compute is waking up or busy/i)
		).toBeInTheDocument()
		expect(screen.getByRole('button', { name: /create neon connection/i })).toBeDisabled()

		await user.click(screen.getByRole('button', { name: 'Retry' }))

		await waitFor(function () {
			expect(screen.getByRole('button', { name: /create neon connection/i })).toBeEnabled()
		})
	})

	it('keeps branch, database, and role selections when re-clicking the active project', async function () {
		const user = userEvent.setup()

		render(<NeonConnectFlow onComplete={vi.fn()} />)

		const projectButton = await screen.findByRole('button', { name: /my-app/i })
		await user.click(projectButton)

		await waitFor(function () {
			expect(screen.getByRole('button', { name: /create neon connection/i })).toBeEnabled()
		})

		await user.click(projectButton)

		expect(screen.getByRole('button', { name: /create neon connection/i })).toBeEnabled()
	})

	it('loads projects directly without org_id for org-scoped API keys', async function () {
		neonApiMocks.listNeonOrganizations.mockResolvedValueOnce({
			requiresOrgId: false,
			organizations: []
		})

		render(<NeonConnectFlow onComplete={vi.fn()} />)

		expect(await screen.findByRole('button', { name: /my-app/i })).toBeInTheDocument()
		expect(neonApiMocks.listNeonProjects).toHaveBeenCalledWith(null)
	})

	it('still preselects the database owner role when roles resolve before databases', async function () {
		const user = userEvent.setup()
		let resolveDatabases: (value: Array<{ name: string; ownerName: string }>) => void =
			function () {}
		neonApiMocks.listNeonBranchDatabases.mockImplementationOnce(function () {
			return new Promise(function (resolve) {
				resolveDatabases = resolve
			})
		})
		neonApiMocks.listNeonBranchRoles.mockResolvedValueOnce([
			{ name: 'readonly', protected: false },
			{ name: 'app_owner', protected: false }
		])
		const onComplete = vi.fn()

		render(<NeonConnectFlow onComplete={onComplete} />)

		await user.click(await screen.findByRole('button', { name: /my-app/i }))

		expect(await screen.findByRole('button', { name: /readonly/i })).toBeInTheDocument()

		resolveDatabases([{ name: 'neondb', ownerName: 'app_owner' }])

		await waitFor(function () {
			expect(screen.getByRole('button', { name: /create neon connection/i })).toBeEnabled()
		})

		await user.click(screen.getByRole('button', { name: /create neon connection/i }))

		await waitFor(function () {
			expect(neonApiMocks.createNeonConnectionUri).toHaveBeenCalledWith({
				projectId: 'proj-1',
				branchId: 'br-main',
				databaseName: 'neondb',
				roleName: 'app_owner',
				pooled: true
			})
		})
	})
})
