import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the docker-client module
vi.mock('@/features/docker-manager/api/docker-client', () => ({
	checkDockerAvailability: vi.fn(),
	getContainerLogs: vi.fn(),
	copyToContainer: vi.fn().mockResolvedValue(null),
	execCommand: vi.fn().mockResolvedValue({ stdout: '', stderr: '', exitCode: 0 })
}))

describe('seedDatabase', () => {
	// We need to keep a reference to the dynamically imported module
	let containerService: any
	let dockerClient: any

	beforeEach(async () => {
		vi.resetModules() // Important: clear cache so isTauri is re-evaluated
		vi.clearAllMocks()

		// Mock Tauri environment to ensure we test the real implementation
		Object.defineProperty(window, '__TAURI_INTERNALS__', {
			value: {},
			writable: true,
			configurable: true
		})

		// Re-import modules after setting up environment
		dockerClient = await import('@/features/docker-manager/api/docker-client')
		containerService = await import('@/features/docker-manager/api/container-service')
	})

	afterEach(() => {
		// Cleanup environment
		// @ts-ignore
		delete window['__TAURI_INTERNALS__']
	})

	it('copies the chosen seed file into the container', async () => {
		const { copyToContainer } = dockerClient
		vi.mocked(copyToContainer).mockResolvedValueOnce({ name: 'seed.sql', sizeBytes: 12 })

		const file = await containerService.chooseSeedFile('container-123')

		expect(copyToContainer).toHaveBeenCalledWith('container-123', '/tmp/seed.sql', ['sql'])
		expect(file).toEqual({ name: 'seed.sql', sizeBytes: 12 })
	})

	it('should exec the seed file and clean up', async () => {
		const { execCommand } = dockerClient

		const result = await containerService.seedDatabase('container-123', {
			user: 'testuser',
			database: 'testdb'
		})

		expect(execCommand).toHaveBeenCalledWith('container-123', [
			'psql',
			'-v',
			'ON_ERROR_STOP=1',
			'-U',
			'testuser',
			'-d',
			'testdb',
			'-f',
			'/tmp/seed.sql'
		])
		expect(execCommand).toHaveBeenCalledWith('container-123', ['rm', '/tmp/seed.sql'])
		expect(result).toEqual({ success: true })
	})

	it('should handle exec failure', async () => {
		const { execCommand } = dockerClient

		vi.mocked(execCommand).mockResolvedValueOnce({
			stdout: '',
			stderr: 'psql error',
			exitCode: 1
		})

		const result = await containerService.seedDatabase('container-123', {
			user: 'u',
			database: 'd'
		})

		expect(result.success).toBe(false)
		expect(result.error).toContain('psql error')
	})
})
