import { render, screen, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { DockerView } from '@/features/docker-manager/components/docker-view'
import * as useContainersModule from '@/features/docker-manager/api/queries/use-containers'
import * as useCreateContainerModule from '@/features/docker-manager/api/mutations/use-create-container'
import { TooltipProvider } from '@/shared/ui/tooltip'

// Mock UI components to avoid dependency issues and focus on logic
vi.mock('@studio/shared/ui/use-toast', () => ({
	useToast: () => ({ toast: vi.fn() })
}))

vi.mock('@/features/docker-manager/components/container-list', () => ({
	ContainerList: ({ containers, isLoading }: any) => (
		<div data-testid='container-list'>
			{isLoading ? 'Loading containers...' : `Containers: ${containers?.length || 0}`}
		</div>
	)
}))

vi.mock('@/features/docker-manager/components/container-details-panel', () => ({
	ContainerDetailsPanel: () => <div data-testid='container-details' />
}))

vi.mock('@/features/docker-manager/components/create-container-panel', () => ({
	CreateContainerPanel: () => <div data-testid='create-panel' />
}))

vi.mock('@/features/docker-manager/components/sandbox-indicator', () => ({
	SandboxIndicator: () => <div data-testid='sandbox-indicator' />
}))

vi.mock('@/features/docker-manager/api/mutations/use-container-actions', () => ({
	useContainerActions: () => ({
		mutate: vi.fn(),
		isPending: false
	}),
	useRemoveContainer: () => ({
		mutate: vi.fn(),
		isPending: false
	})
}))

describe('DockerView', () => {
	const mockCreateContainer = {
		mutate: vi.fn(),
		isPending: false
	}

	beforeEach(() => {
		vi.clearAllMocks()

		// Default mocks
		vi.spyOn(useCreateContainerModule, 'useCreateContainer').mockReturnValue(
			mockCreateContainer as any
		)
	})

	function renderWithProviders(component: any) {
		const queryClient = new QueryClient({
			defaultOptions: {
				queries: { retry: false },
				mutations: { retry: false }
			}
		})

		return render(
			<QueryClientProvider client={queryClient}>
				<MemoryRouter>
					<TooltipProvider>{component}</TooltipProvider>
				</MemoryRouter>
			</QueryClientProvider>
		)
	}

	it('renders the shell instead of blocking while docker availability is pending', () => {
		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: undefined,
			isLoading: true
		} as any)

		vi.spyOn(useContainersModule, 'useContainers').mockReturnValue({
			data: [],
			isLoading: true
		} as any)

		vi.spyOn(useContainersModule, 'useContainerSearch').mockReturnValue([])

		renderWithProviders(<DockerView />)
		expect(screen.queryByText('Checking Docker status...')).not.toBeInTheDocument()
		expect(screen.getByTestId('container-list')).toHaveTextContent('Loading containers...')
	})

	it('shows error when docker is not available', () => {
		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: { available: false, error: 'Connection failed' },
			isLoading: false
		} as any)

		vi.spyOn(useContainersModule, 'useContainers').mockReturnValue({
			data: [],
			isLoading: false
		} as any)

		vi.spyOn(useContainersModule, 'useContainerSearch').mockReturnValue([])

		renderWithProviders(<DockerView />)
		expect(screen.getByText('Docker not available')).toBeInTheDocument()
		expect(screen.getByText('Connection failed')).toBeInTheDocument()
	})

	it('distinguishes Docker not installed, not running, and permission denied', () => {
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
			'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36'
		)
		vi.spyOn(useContainersModule, 'useContainers').mockReturnValue({
			data: [],
			isLoading: false
		} as any)
		vi.spyOn(useContainersModule, 'useContainerSearch').mockReturnValue([])

		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: {
				available: false,
				reason: 'not_installed',
				error: 'Failed to run docker: No such file or directory (os error 2)'
			},
			isLoading: false
		} as any)
		const { unmount: unmountNotInstalled } = renderWithProviders(<DockerView />)
		expect(screen.getByText('Docker is not installed')).toBeInTheDocument()
		expect(screen.queryByText(/systemctl start docker/)).not.toBeInTheDocument()
		expect(screen.queryByText(/usermod -aG docker/)).not.toBeInTheDocument()
		unmountNotInstalled()

		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: {
				available: false,
				reason: 'not_running',
				error: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?'
			},
			isLoading: false
		} as any)
		const { unmount: unmountNotRunning } = renderWithProviders(<DockerView />)
		expect(screen.getByText('Docker is not running')).toBeInTheDocument()
		expect(screen.getByText(/systemctl start docker/)).toBeInTheDocument()
		expect(screen.queryByText(/usermod -aG docker/)).not.toBeInTheDocument()
		unmountNotRunning()

		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: {
				available: false,
				reason: 'permission_denied',
				error: 'permission denied while trying to connect to the Docker daemon socket'
			},
			isLoading: false
		} as any)
		renderWithProviders(<DockerView />)
		expect(screen.getByText('Docker permission denied')).toBeInTheDocument()
		expect(screen.getByText(/usermod -aG docker/)).toBeInTheDocument()
		expect(screen.queryByText(/systemctl start docker/)).not.toBeInTheDocument()
	})

	it('renders container list when docker is available', () => {
		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: { available: true },
			isLoading: false
		} as any)

		const mockContainers = [
			{ id: '1', names: ['test-1'], state: 'running', created: Date.now() },
			{ id: '2', names: ['test-2'], state: 'exited', created: Date.now() }
		]

		vi.spyOn(useContainersModule, 'useContainers').mockReturnValue({
			data: mockContainers,
			isLoading: false
		} as any)

		// Mock search to return all containers
		vi.spyOn(useContainersModule, 'useContainerSearch').mockReturnValue(mockContainers as any)

		renderWithProviders(<DockerView />)
		expect(screen.getByText('Containers: 2')).toBeInTheDocument()
		expect(screen.getByText('Docker')).toBeInTheDocument()
	})

	it('opens the create drawer when "New container" is clicked', () => {
		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: { available: true },
			isLoading: false
		} as any)

		vi.spyOn(useContainersModule, 'useContainers').mockReturnValue({
			data: [],
			isLoading: false
		} as any)

		vi.spyOn(useContainersModule, 'useContainerSearch').mockReturnValue([])

		renderWithProviders(<DockerView />)

		expect(screen.queryByTestId('create-panel')).not.toBeInTheDocument()
		fireEvent.click(screen.getByText('New container'))

		expect(screen.getByTestId('create-panel')).toBeInTheDocument()
		expect(screen.getByRole('dialog')).toBeInTheDocument()
	})
})
