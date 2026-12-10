import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { DockerView } from '@/features/docker-manager/components/docker-view'
import * as useContainersModule from '@/features/docker-manager/api/queries/use-containers'
import type { DockerContainer } from '@/features/docker-manager/types'
import { TooltipProvider } from '@/shared/ui/tooltip'

const mutateAction = vi.fn()
const removeAsync = vi.fn()

vi.mock('@studio/shared/ui/use-toast', () => ({
	useToast: () => ({ toast: vi.fn() })
}))

vi.mock('@/features/docker-manager/components/container-details-panel', () => ({
	ContainerDetailsPanel: () => <div data-testid='container-details' />
}))

vi.mock('@/features/docker-manager/api/mutations/use-create-container', () => ({
	useCreateContainer: () => ({ mutate: vi.fn(), isPending: false })
}))

vi.mock('@/features/docker-manager/api/mutations/use-container-actions', () => ({
	useContainerActions: () => ({ mutate: mutateAction, isPending: false }),
	useRemoveContainer: () => ({ mutateAsync: removeAsync, isPending: false })
}))

function makeContainer(id: string, state: DockerContainer['state']): DockerContainer {
	return {
		id,
		name: `db-${id}`,
		image: 'postgres',
		imageTag: '17',
		state,
		health: 'none',
		origin: 'external',
		createdAt: Date.now(),
		ports: [],
		labels: {},
		volumes: [],
		env: []
	}
}

const containers = [
	makeContainer('a', 'running'),
	makeContainer('b', 'running'),
	makeContainer('c', 'exited')
]

function renderView() {
	const queryClient = new QueryClient()
	return render(
		<QueryClientProvider client={queryClient}>
			<MemoryRouter>
				<TooltipProvider>
					<DockerView />
				</TooltipProvider>
			</MemoryRouter>
		</QueryClientProvider>
	)
}

function row(name: string) {
	return screen.getByRole('option', { name: new RegExp(name) })
}

describe('DockerView selection and context menu', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		removeAsync.mockResolvedValue({ success: true })
		vi.spyOn(useContainersModule, 'useDockerAvailability').mockReturnValue({
			data: { available: true },
			isLoading: false
		} as any)
		vi.spyOn(useContainersModule, 'useContainers').mockReturnValue({
			data: containers,
			isLoading: false
		} as any)
		vi.spyOn(useContainersModule, 'useContainerSearch').mockReturnValue(containers)
	})

	it('ctrl-click adds rows to the selection and the menu acts on all of them', async () => {
		renderView()

		fireEvent.click(row('db-a'))
		fireEvent.click(row('db-b'), { ctrlKey: true })
		expect(row('db-a')).toHaveAttribute('aria-selected', 'true')
		expect(row('db-b')).toHaveAttribute('aria-selected', 'true')
		expect(row('db-c')).toHaveAttribute('aria-selected', 'false')

		fireEvent.contextMenu(row('db-b'))
		fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop 2 containers' }))
		expect(mutateAction).toHaveBeenCalledTimes(2)
		expect(mutateAction).toHaveBeenCalledWith({ containerId: 'a', action: 'stop' })
		expect(mutateAction).toHaveBeenCalledWith({ containerId: 'b', action: 'stop' })
	})

	it('right-click outside the selection targets only that row', async () => {
		renderView()

		fireEvent.click(row('db-a'))
		fireEvent.click(row('db-b'), { ctrlKey: true })
		fireEvent.contextMenu(row('db-c'))

		expect(await screen.findByRole('menuitem', { name: 'Start' })).toBeInTheDocument()
		expect(row('db-a')).toHaveAttribute('aria-selected', 'false')
		expect(row('db-c')).toHaveAttribute('aria-selected', 'true')
	})

	it('removes every selected container after confirming', async () => {
		renderView()

		fireEvent.click(row('db-a'))
		fireEvent.click(row('db-c'), { ctrlKey: true })
		fireEvent.contextMenu(row('db-a'))
		fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove 2 containers' }))
		fireEvent.click(await screen.findByRole('button', { name: 'Remove 2 containers' }))

		await waitFor(() => expect(removeAsync).toHaveBeenCalledTimes(2))
		expect(removeAsync).toHaveBeenCalledWith({
			containerId: 'a',
			options: { force: true, removeVolumes: false }
		})
		expect(removeAsync).toHaveBeenCalledWith({
			containerId: 'c',
			options: { force: true, removeVolumes: false }
		})
	})
})
