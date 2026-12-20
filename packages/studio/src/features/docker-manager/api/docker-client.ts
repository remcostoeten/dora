import { Channel } from '@tauri-apps/api/core'
import {
	commands,
	type DockerCreateDatabaseContainer,
	type DockerOutput,
	type DockerStreamEvent
} from '@studio/lib/bindings'
import { MANAGED_LABEL_KEY, MANAGED_LABEL_VALUE } from '../constants'
import type {
	DockerContainer,
	DockerAvailability,
	ContainerState,
	ContainerHealth,
	ContainerSize,
	PortMapping,
	VolumeMount,
	ContainerLogsOptions,
	ContainerTerminalHandlers,
	ContainerTerminalSession
} from '../types'

type DockerInspectResult = {
	Id: string
	Name: string
	Config: {
		Image: string
		Labels: Record<string, string>
		Env: string[]
	}
	State: {
		Status: string
		Running: boolean
		Paused: boolean
		Health?: {
			Status: string
		}
	}
	Created: string
	HostConfig: {
		PortBindings: Record<string, Array<{ HostPort: string }>>
		Binds?: string[]
	}
	Mounts?: Array<{
		Name: string
		Destination: string
		Type: string
	}>
}

type DockerPsResult = {
	ID: string
	Names: string
	Image: string
	State: string
	Status: string
	Ports: string
	Labels: string
	CreatedAt: string
}

type DockerResult = { stdout: string; stderr: string; exitCode: number }

type BindingResult<T> = { status: 'ok'; data: T } | { status: 'error'; error: { detail: string } }

function unwrap<T>(result: BindingResult<T>): T {
	if (result.status === 'error') {
		throw new Error(result.error.detail)
	}
	return result.data
}

async function runDocker(call: Promise<BindingResult<DockerOutput>>): Promise<DockerResult> {
	const output = unwrap(await call)
	return { stdout: output.stdout, stderr: output.stderr, exitCode: output.exit_code }
}

function createSessionId(): string {
	return crypto.randomUUID()
}

type StreamHandlers = {
	onOutput: (data: string) => void
	onError: (message: string) => void
	onClose?: (code: number | null, signal: number | null) => void
}

function createStreamChannel(handlers: StreamHandlers): Channel<DockerStreamEvent> {
	const channel = new Channel<DockerStreamEvent>()
	channel.onmessage = function (event) {
		if (event.type === 'output') handlers.onOutput(event.data)
		else if (event.type === 'error') handlers.onError(event.message)
		else handlers.onClose?.(event.code, event.signal)
	}
	return channel
}

async function endSession(sessionId: string): Promise<void> {
	unwrap(await commands.dockerSessionEnd(sessionId))
}

export function classifyDockerUnavailableReason(
	message: string,
	fromSpawnFailure = false
): NonNullable<DockerAvailability['reason']> {
	const lower = message.toLowerCase()
	if (
		lower.includes('permission denied') ||
		lower.includes('access is denied') ||
		lower.includes('eacces') ||
		lower.includes('eperm')
	) {
		return 'permission_denied'
	}
	if (
		fromSpawnFailure &&
		(lower.includes('no such file') ||
			lower.includes('not found') ||
			lower.includes('cannot find') ||
			lower.includes('os error 2') ||
			lower.includes('enoent'))
	) {
		return 'not_installed'
	}
	if (
		lower.includes('command not found') ||
		(lower.includes('failed to run docker') &&
			(lower.includes('no such file') ||
				lower.includes('not found') ||
				lower.includes('cannot find') ||
				lower.includes('os error 2') ||
				lower.includes('enoent')))
	) {
		return 'not_installed'
	}
	if (
		lower.includes('cannot connect to the docker daemon') ||
		lower.includes('is the docker daemon running') ||
		lower.includes('docker desktop is not running') ||
		lower.includes('docker is not running') ||
		lower.includes('error during connect') ||
		lower.includes('connection refused') ||
		lower.includes('docker.sock') ||
		lower.includes('pipe/docker_engine')
	) {
		return 'not_running'
	}
	return 'unknown'
}

export async function checkDockerAvailability(): Promise<DockerAvailability> {
	try {
		const result = await runDocker(commands.dockerInfo())

		if (result.exitCode !== 0) {
			const error = result.stderr.trim() || 'Docker is not running'
			return {
				available: false,
				error,
				reason: classifyDockerUnavailableReason(error, false)
			}
		}

		return {
			available: true,
			version: result.stdout.trim()
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : 'Failed to connect to Docker'
		return {
			available: false,
			error: message,
			reason: classifyDockerUnavailableReason(message, true)
		}
	}
}

export async function listContainers(
	showAll: boolean = true,
	filterPrefix: boolean = true
): Promise<DockerContainer[]> {
	const result = await runDocker(commands.dockerListContainers(showAll, filterPrefix))

	if (result.exitCode !== 0) {
		throw new Error(result.stderr || 'Failed to list containers')
	}

	const lines = result.stdout.trim().split('\n').filter(Boolean)

	const containerIds: string[] = []
	for (const line of lines) {
		try {
			const parsed: DockerPsResult = JSON.parse(line)
			containerIds.push(parsed.ID)
		} catch {
			continue
		}
	}

	return inspectContainers(containerIds)
}

async function inspectContainers(containerIds: string[]): Promise<DockerContainer[]> {
	if (containerIds.length === 0) {
		return []
	}

	const result = await runDocker(commands.dockerInspectContainers(containerIds))

	if (result.exitCode !== 0 && !result.stdout.trim()) {
		throw new Error(result.stderr || 'Failed to inspect containers')
	}

	const inspectData: DockerInspectResult[] = JSON.parse(result.stdout)

	return inspectData.map(parseInspectResult)
}

export async function getContainerDetails(containerId: string): Promise<DockerContainer | null> {
	try {
		const result = await runDocker(commands.dockerInspectContainers([containerId]))

		if (result.exitCode !== 0) {
			return null
		}

		const inspectData: DockerInspectResult[] = JSON.parse(result.stdout)
		if (inspectData.length === 0) {
			return null
		}

		const data = inspectData[0]
		return parseInspectResult(data)
	} catch {
		return null
	}
}

function parseInspectResult(data: DockerInspectResult): DockerContainer {
	const name = data.Name.startsWith('/') ? data.Name.slice(1) : data.Name
	const [image, tag] = parseImageTag(data.Config.Image)

	return {
		id: data.Id,
		name,
		image,
		imageTag: tag,
		state: mapContainerState(data.State.Status),
		health: mapContainerHealth(data.State.Health?.Status),
		origin:
			data.Config.Labels[MANAGED_LABEL_KEY] === MANAGED_LABEL_VALUE ? 'managed' : 'external',
		createdAt: new Date(data.Created).getTime(),
		ports: parsePortBindings(data.HostConfig.PortBindings),
		labels: data.Config.Labels || {},
		volumes: parseVolumeMounts(data.Mounts),
		env: data.Config.Env || []
	}
}

function parseImageTag(imageString: string): [string, string] {
	const lastSlashIndex = imageString.lastIndexOf('/')
	const tagSeparatorIndex = imageString.indexOf(':', lastSlashIndex)

	if (tagSeparatorIndex !== -1) {
		return [imageString.slice(0, tagSeparatorIndex), imageString.slice(tagSeparatorIndex + 1)]
	}

	return [imageString, 'latest']
}

function mapContainerState(status: string): ContainerState {
	const stateMap: Record<string, ContainerState> = {
		created: 'created',
		running: 'running',
		paused: 'paused',
		restarting: 'running',
		removing: 'exited',
		exited: 'exited',
		dead: 'dead'
	}
	return stateMap[status.toLowerCase()] || 'exited'
}

function mapContainerHealth(status: string | undefined): ContainerHealth {
	if (!status) {
		return 'none'
	}

	const healthMap: Record<string, ContainerHealth> = {
		starting: 'starting',
		healthy: 'healthy',
		unhealthy: 'unhealthy'
	}
	return healthMap[status.toLowerCase()] || 'none'
}

function parsePortBindings(
	bindings: Record<string, Array<{ HostPort: string }>> | undefined
): PortMapping[] {
	if (!bindings) {
		return []
	}

	const ports: PortMapping[] = []

	for (const [containerPortSpec, hostBindings] of Object.entries(bindings)) {
		if (!hostBindings || hostBindings.length === 0) {
			continue
		}

		const [portStr, protocol] = containerPortSpec.split('/')
		const containerPort = parseInt(portStr, 10)

		for (const binding of hostBindings) {
			const hostPort = parseInt(binding.HostPort, 10)
			if (!isNaN(hostPort) && !isNaN(containerPort)) {
				ports.push({
					hostPort,
					containerPort,
					protocol: protocol === 'udp' ? 'udp' : 'tcp'
				})
			}
		}
	}

	return ports
}

function parseVolumeMounts(
	mounts: Array<{ Name: string; Destination: string; Type: string }> | undefined
): VolumeMount[] {
	if (!mounts) {
		return []
	}

	return mounts.map(function (mount) {
		return {
			name: mount.Name || 'anonymous',
			mountPath: mount.Destination,
			isEphemeral: mount.Type !== 'volume'
		}
	})
}

export async function getContainerLogs(
	containerId: string,
	options: ContainerLogsOptions = {}
): Promise<string> {
	const result = await runDocker(
		commands.dockerContainerLogs(containerId, options.tail ?? null, options.since ?? null)
	)

	return result.stdout + result.stderr
}

export async function streamContainerLogs(
	containerId: string,
	onLog: (line: string) => void,
	onError: (error: string) => void,
	tail: number = 100
): Promise<() => void> {
	const sessionId = createSessionId()
	const channel = createStreamChannel({ onOutput: onLog, onError })
	unwrap(await commands.dockerStreamLogs(sessionId, containerId, tail, channel))

	return function () {
		void endSession(sessionId)
	}
}

export async function streamContainerStats(
	containerId: string,
	onLine: (line: string) => void
): Promise<() => void> {
	const sessionId = createSessionId()
	const channel = createStreamChannel({
		onOutput: onLine,
		onError: function (message) {
			console.error('Container stats stream error:', message)
		}
	})
	unwrap(await commands.dockerStreamStats(sessionId, containerId, channel))

	return function () {
		void endSession(sessionId)
	}
}

export async function openContainerTerminal(
	containerId: string,
	handlers: ContainerTerminalHandlers
): Promise<ContainerTerminalSession> {
	const sessionId = createSessionId()
	const channel = createStreamChannel(handlers)
	unwrap(await commands.dockerOpenTerminal(sessionId, containerId, channel))

	return {
		write: async function (data: string) {
			unwrap(await commands.dockerSessionWrite(sessionId, data))
		},
		kill: function () {
			return endSession(sessionId)
		}
	}
}

async function runContainerAction(
	containerId: string,
	action: 'start' | 'stop' | 'restart'
): Promise<void> {
	const result = await runDocker(commands.dockerContainerAction(containerId, action))

	if (result.exitCode !== 0) {
		throw new Error(result.stderr || `Failed to ${action} container`)
	}
}

export async function startContainer(containerId: string): Promise<void> {
	return runContainerAction(containerId, 'start')
}

export async function stopContainer(containerId: string): Promise<void> {
	return runContainerAction(containerId, 'stop')
}

export async function restartContainer(containerId: string): Promise<void> {
	return runContainerAction(containerId, 'restart')
}

export async function removeContainer(
	containerId: string,
	options: { force?: boolean; removeVolumes?: boolean } = {}
): Promise<void> {
	const result = await runDocker(
		commands.dockerRemoveContainer(
			containerId,
			Boolean(options.force),
			Boolean(options.removeVolumes)
		)
	)

	if (result.exitCode !== 0) {
		throw new Error(result.stderr || 'Failed to remove container')
	}
}

export async function pullImage(image: string, tag: string = 'latest'): Promise<void> {
	const result = await runDocker(commands.dockerPullImage(image, tag))

	if (result.exitCode !== 0) {
		throw new Error(result.stderr || `Failed to pull image ${image}:${tag}`)
	}
}

export async function imageExists(image: string, tag: string = 'latest'): Promise<boolean> {
	return unwrap(await commands.dockerImageExists(image, tag))
}

export async function createContainer(spec: DockerCreateDatabaseContainer): Promise<DockerResult> {
	return runDocker(commands.dockerCreateDatabaseContainer(spec))
}

/**
 * @name copyToContainer
 * @description Opens the native file picker in the backend and copies the chosen file into the container. The host path never passes through the webview.
 * @example
 * const copied = await copyToContainer(container.id, '/tmp/seed.sql', ['sql'])
 */
export async function copyToContainer(
	containerId: string,
	containerPath: string,
	extensions: string[] = []
): Promise<{ name: string; sizeBytes: number } | null> {
	const copied = unwrap(
		await commands.dockerCopyFileToContainer(containerId, containerPath, null, extensions)
	)
	return copied ? { name: copied.name, sizeBytes: copied.size_bytes } : null
}

export async function execCommand(containerId: string, command: string[]): Promise<DockerResult> {
	return runDocker(commands.dockerExec(containerId, command))
}

export async function getContainerSizes(): Promise<ContainerSize[]> {
	const result = await runDocker(commands.dockerSystemDf())

	if (result.exitCode !== 0) {
		throw new Error(result.stderr || 'Failed to get container sizes')
	}

	const sizes: ContainerSize[] = []
	const lines = result.stdout.trim().split('\n').filter(Boolean)

	for (const line of lines) {
		try {
			const parsed = JSON.parse(line)
			if (parsed.Containers) {
				for (const container of parsed.Containers) {
					sizes.push({
						containerId: container.ID || '',
						virtualSize: parseSize(container.Size || '0B'),
						rwSize: parseSize(container.RWSize || '0B')
					})
				}
			}
		} catch {
			continue
		}
	}

	return sizes
}

function parseSize(sizeStr: string): number {
	const match = sizeStr.match(/^([\d.]+)\s*([KMGT]?i?B?)$/i)
	if (!match) return 0

	const value = parseFloat(match[1])
	const unit = match[2].toUpperCase().replace('I', '')

	const multipliers: Record<string, number> = {
		B: 1,
		KB: 1024,
		MB: 1024 * 1024,
		GB: 1024 * 1024 * 1024,
		TB: 1024 * 1024 * 1024 * 1024
	}

	return value * (multipliers[unit] || 1)
}
