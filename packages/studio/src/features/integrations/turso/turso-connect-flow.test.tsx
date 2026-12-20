import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TursoConnectFlow } from './turso-connect-flow'

const tursoApiMocks = vi.hoisted(() => ({
	isTursoConnected: vi.fn(),
	isTursoCliAvailable: vi.fn(),
	isTursoCliLoggedIn: vi.fn(),
	getTursoAccount: vi.fn(),
	saveTursoToken: vi.fn(),
	mintTursoToken: vi.fn(),
	loginTursoCli: vi.fn(),
	installTursoCli: vi.fn(),
	disconnectTurso: vi.fn(),
	createTursoToken: vi.fn(),
	buildTursoConnectionUrl: vi.fn((host: string) => `libsql://${host}`)
}))

let databasesForTest: Array<{
	name: string
	organizationSlug: string
	hostname: string
	primaryRegion: string
}> = []
const refreshMock = vi.fn()

vi.mock('./turso-api', () => tursoApiMocks)
vi.mock('./use-turso-databases', () => ({
	useTursoDatabases: () => ({
		databases: databasesForTest,
		isLoading: false,
		error: null,
		refresh: refreshMock,
		reset: vi.fn()
	})
}))
vi.mock('@studio/core/data-provider', () => ({
	useIsTauri: () => true
}))
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn()
}))

describe('TursoConnectFlow empty states', function () {
	beforeEach(function () {
		vi.clearAllMocks()
		databasesForTest = []
		tursoApiMocks.isTursoConnected.mockResolvedValue(true)
		tursoApiMocks.isTursoCliAvailable.mockResolvedValue(false)
		tursoApiMocks.isTursoCliLoggedIn.mockResolvedValue(false)
		tursoApiMocks.getTursoAccount.mockResolvedValue([{ slug: 'acme', name: 'Acme' }])
	})

	it('renders an empty state with Refresh when the Turso account has no databases', async function () {
		render(<TursoConnectFlow onComplete={vi.fn()} />)

		expect(await screen.findByText('No Turso databases found')).toBeInTheDocument()
		await userEvent.click(screen.getByRole('button', { name: /^refresh$/i }))
		expect(refreshMock).toHaveBeenCalledTimes(1)
	})

	it('renders a no-matches state with Clear search when filtering hides all Turso databases', async function () {
		databasesForTest = [
			{
				name: 'analytics-prod',
				organizationSlug: 'acme',
				hostname: 'analytics-prod-acme.turso.io',
				primaryRegion: 'ams'
			}
		]

		render(<TursoConnectFlow onComplete={vi.fn()} />)

		expect(await screen.findByText('analytics-prod')).toBeInTheDocument()
		await userEvent.type(screen.getByLabelText('Search Turso databases'), 'nonexistent')

		expect(screen.getByText('No matching databases')).toBeInTheDocument()
		await userEvent.click(screen.getByRole('button', { name: /clear search/i }))
		expect(screen.getByText('analytics-prod')).toBeInTheDocument()
	})
})
