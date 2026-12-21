import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NeonConnectFlow } from '@studio/features/integrations/neon/neon-connect-flow'
import {
	createNeonConnectionUri,
	isNeonConnected
} from '@studio/features/integrations/neon/neon-api'

vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn()
}))

vi.mock('@studio/core/data-provider', () => ({
	useIsTauri: () => true
}))

vi.mock('@studio/features/integrations/neon/neon-api', () => ({
	isNeonConnected: vi.fn().mockResolvedValue(false),
	saveNeonToken: vi.fn(),
	createNeonConnectionUri: vi.fn().mockResolvedValue('postgres://neon.example/db'),
	disconnectNeon: vi.fn(),
	getNeonAccount: vi.fn().mockResolvedValue({ email: 'dev@example.com', name: 'Dev' }),
	listNeonOrganizations: vi.fn().mockResolvedValue([]),
	listNeonProjects: vi.fn().mockResolvedValue([]),
	listNeonBranches: vi.fn().mockResolvedValue([]),
	listNeonBranchDatabases: vi.fn().mockResolvedValue([]),
	listNeonBranchRoles: vi.fn().mockResolvedValue([])
}))

const MOCK_ORGANIZATIONS: Array<{ id: string; name: string }> = []
const MOCK_PROJECTS = [
	{
		id: 'superlis',
		name: 'superlis',
		regionId: 'aws-us-east-2'
	}
]
const MOCK_DATABASES = [{ name: 'neondb', ownerName: 'owner' }]
const MOCK_ROLES = [{ name: 'owner', protected: false }]

vi.mock('@studio/features/integrations/neon/use-neon-organizations', () => ({
	useNeonOrganizations: () => ({
		organizations: MOCK_ORGANIZATIONS,
		requiresOrgId: false,
		isLoading: false,
		hasLoaded: true,
		error: null,
		refresh: vi.fn(),
		reset: vi.fn()
	})
}))

vi.mock('@studio/features/integrations/neon/use-neon-projects', () => ({
	useNeonProjects: () => ({
		projects: MOCK_PROJECTS,
		unavailableProjectIds: [],
		isLoading: false,
		error: null,
		refresh: vi.fn(),
		reset: vi.fn()
	})
}))

// Branch list the picker reads; mutated per-test to exercise single- vs
// multi-branch projects without re-rendering the whole flow by hand.
let branchesForTest: Array<{ id: string; name: string; isDefault: boolean }> = []

vi.mock('@studio/features/integrations/neon/use-neon-branches', () => ({
	useNeonBranches: () => ({
		branches: branchesForTest,
		isLoading: false,
		error: null,
		refresh: vi.fn()
	})
}))

vi.mock('@studio/features/integrations/neon/use-neon-branch-resources', () => ({
	useNeonBranchResources: () => ({
		databases: MOCK_DATABASES,
		isLoadingDatabases: false,
		databasesError: null,
		refreshDatabases: vi.fn(),
		roles: MOCK_ROLES,
		isLoadingRoles: false,
		rolesError: null,
		refreshRoles: vi.fn()
	})
}))

describe('NeonConnectFlow', function () {
	beforeEach(function () {
		branchesForTest = [{ id: 'br-main', name: 'main', isDefault: true }]
		vi.mocked(createNeonConnectionUri).mockClear()
	})

	it('copies the Neon API key URL when the external link helper is used', async function () {
		const writeText = vi.fn().mockResolvedValue(undefined)
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText }
		})

		render(<NeonConnectFlow onComplete={vi.fn()} />)

		await userEvent.click(screen.getByRole('button', { name: /copy url here/i }))

		expect(writeText).toHaveBeenCalledWith('https://console.neon.tech/app/settings/api-keys')
		expect(screen.getByText('Copied')).toBeInTheDocument()
	})

	it('keeps the create action in a sticky action bar after a project is selected', async function () {
		vi.mocked(isNeonConnected).mockResolvedValueOnce(true)
		const onComplete = vi.fn()

		render(<NeonConnectFlow onComplete={onComplete} />)

		await userEvent.click(await screen.findByRole('button', { name: /superlis/i }))

		const createButton = screen.getByRole('button', { name: /create neon connection/i })
		expect(createButton.closest('[data-neon-action-bar]')).toHaveClass('sticky')

		await waitFor(() => {
			expect(createButton).toBeEnabled()
		})
		await userEvent.click(createButton)
		expect(createNeonConnectionUri).toHaveBeenCalled()
	})

	it('shows a branch picker for multi-branch projects and connects to the chosen branch', async function () {
		vi.mocked(isNeonConnected).mockResolvedValueOnce(true)
		branchesForTest = [
			{ id: 'br-main', name: 'main', isDefault: true },
			{ id: 'br-preview', name: 'preview/pr-123', isDefault: false }
		]
		const onComplete = vi.fn()

		render(<NeonConnectFlow onComplete={onComplete} />)

		await userEvent.click(await screen.findByRole('button', { name: /superlis/i }))

		// Both branches surface; the primary is labeled.
		const previewBranch = await screen.findByRole('button', { name: /preview\/pr-123/i })
		expect(screen.getByRole('button', { name: /main.*primary/i })).toBeInTheDocument()

		await userEvent.click(previewBranch)
		const createButton = screen.getByRole('button', { name: /create neon connection/i })
		await waitFor(() => {
			expect(createButton).toBeEnabled()
		})
		await userEvent.click(createButton)

		// The non-primary branch id is threaded into the URI minter and labels
		// the connection.
		expect(createNeonConnectionUri).toHaveBeenCalledWith({
			projectId: 'superlis',
			branchId: 'br-preview',
			databaseName: 'neondb',
			roleName: 'owner',
			pooled: true
		})
		expect(onComplete).toHaveBeenCalledWith(
			expect.objectContaining({ name: 'superlis · preview/pr-123' })
		)
	})

	it('keeps the one-step branch selection (no branch picker) for single-branch projects', async function () {
		vi.mocked(isNeonConnected).mockResolvedValueOnce(true)
		branchesForTest = [{ id: 'br-main', name: 'main', isDefault: true }]

		render(<NeonConnectFlow onComplete={vi.fn()} />)

		await userEvent.click(await screen.findByRole('button', { name: /superlis/i }))

		expect(screen.queryByText('Branch')).not.toBeInTheDocument()
		expect(screen.getByRole('button', { name: /create neon connection/i })).toBeInTheDocument()
	})
})
