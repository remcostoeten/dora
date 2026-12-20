import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
	listContainers,
	checkDockerAvailability,
	startContainer,
	stopContainer,
	removeContainer
} from '@/features/docker-manager/api/docker-client'
import { commands } from '@studio/lib/bindings'

vi.mock('@studio/lib/bindings', () => ({
	commands: {
		dockerInfo: vi.fn(),
		dockerListContainers: vi.fn(),
		dockerInspectContainers: vi.fn(),
		dockerContainerAction: vi.fn(),
		dockerRemoveContainer: vi.fn()
	}
}))

function output(stdout: string, exitCode = 0, stderr = '') {
	return { status: 'ok' as const, data: { stdout, stderr, exit_code: exitCode } }
}

describe('docker-client', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		vi.mocked(commands.dockerContainerAction).mockResolvedValue(output(''))
		vi.mocked(commands.dockerRemoveContainer).mockResolvedValue(output(''))
	})

	describe('checkDockerAvailability', () => {
		it('returns the server version when docker info succeeds', async () => {
			vi.mocked(commands.dockerInfo).mockResolvedValueOnce(output('20.10.21\n'))

			const result = await checkDockerAvailability()

			expect(result).toEqual({ available: true, version: '20.10.21' })
		})

		it('returns available false when docker info fails', async () => {
			vi.mocked(commands.dockerInfo).mockResolvedValueOnce(output('', 1, 'command not found'))

			const result = await checkDockerAvailability()

			expect(result).toEqual({
				available: false,
				error: 'command not found',
				reason: 'not_installed'
			})
		})

		it('returns available false when the backend rejects the call', async () => {
			vi.mocked(commands.dockerInfo).mockResolvedValueOnce({
				status: 'error',
				error: { kind: 'Io', detail: 'Failed to run docker' }
			})

			const result = await checkDockerAvailability()

			expect(result).toEqual({
				available: false,
				error: 'Failed to run docker',
				reason: 'unknown'
			})
		})

		it('classifies daemon-stopped and permission-denied errors separately', async () => {
			vi.mocked(commands.dockerInfo).mockResolvedValueOnce(
				output('', 1, 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock')
			)
			expect(await checkDockerAvailability()).toEqual({
				available: false,
				error: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock',
				reason: 'not_running'
			})

			vi.mocked(commands.dockerInfo).mockResolvedValueOnce(
				output(
					'',
					1,
					'permission denied while trying to connect to the Docker daemon socket'
				)
			)
			expect(await checkDockerAvailability()).toEqual({
				available: false,
				error: 'permission denied while trying to connect to the Docker daemon socket',
				reason: 'permission_denied'
			})
		})
	})

	describe('listContainers', () => {
		it('lists and parses containers including Env', async () => {
			vi.mocked(commands.dockerListContainers).mockResolvedValueOnce(
				output('{"ID":"123","Names":"test-container"}\n')
			)
			vi.mocked(commands.dockerInspectContainers).mockResolvedValueOnce(
				output(
					JSON.stringify([
						{
							Id: '123',
							Name: '/test-container',
							Config: {
								Image: 'postgres:14',
								Labels: {},
								Env: ['POSTGRES_PASSWORD=secret']
							},
							State: {
								Status: 'running',
								Running: true,
								Paused: false,
								Health: { Status: 'healthy' }
							},
							Created: '2023-01-01T00:00:00Z',
							HostConfig: {
								PortBindings: {
									'5432/tcp': [{ HostPort: '5432' }]
								}
							}
						}
					])
				)
			)

			const containers = await listContainers()

			expect(commands.dockerListContainers).toHaveBeenCalledWith(true, true)
			expect(containers).toHaveLength(1)
			expect(containers[0]).toMatchObject({
				id: '123',
				name: 'test-container',
				state: 'running',
				health: 'healthy',
				env: ['POSTGRES_PASSWORD=secret'],
				ports: [{ hostPort: 5432, containerPort: 5432, protocol: 'tcp' }]
			})
		})

		it('inspects all containers with a single call', async () => {
			const ps = ['aaa', 'bbb', 'ccc'].map((ID) => JSON.stringify({ ID })).join('\n')
			const inspect = ['aaa', 'bbb', 'ccc'].map((Id) => ({
				Id,
				Name: `/${Id}`,
				Config: { Image: 'postgres:16', Labels: {}, Env: [] },
				State: { Status: 'running', Running: true, Paused: false },
				Created: '2023-01-01T00:00:00Z',
				HostConfig: { PortBindings: {} }
			}))
			vi.mocked(commands.dockerListContainers).mockResolvedValueOnce(output(ps))
			vi.mocked(commands.dockerInspectContainers).mockResolvedValueOnce(
				output(JSON.stringify(inspect))
			)

			const containers = await listContainers()

			expect(containers.map((c) => c.id)).toEqual(['aaa', 'bbb', 'ccc'])
			expect(commands.dockerInspectContainers).toHaveBeenCalledTimes(1)
			expect(commands.dockerInspectContainers).toHaveBeenCalledWith(['aaa', 'bbb', 'ccc'])
		})

		it('skips inspect for an empty container list', async () => {
			vi.mocked(commands.dockerListContainers).mockResolvedValueOnce(output(''))

			const containers = await listContainers()

			expect(containers).toEqual([])
			expect(commands.dockerInspectContainers).not.toHaveBeenCalled()
		})
	})

	describe('container actions', () => {
		it('starts a container', async () => {
			await startContainer('123')
			expect(commands.dockerContainerAction).toHaveBeenCalledWith('123', 'start')
		})

		it('stops a container', async () => {
			await stopContainer('123')
			expect(commands.dockerContainerAction).toHaveBeenCalledWith('123', 'stop')
		})

		it('throws the docker stderr when an action fails', async () => {
			vi.mocked(commands.dockerContainerAction).mockResolvedValueOnce(
				output('', 1, 'No such container: 123')
			)
			await expect(startContainer('123')).rejects.toThrow('No such container: 123')
		})

		it('removes a container with options', async () => {
			await removeContainer('123', { force: true, removeVolumes: true })
			expect(commands.dockerRemoveContainer).toHaveBeenCalledWith('123', true, true)
		})
	})
})
