import {
	POSTGRES_IMAGE,
	POSTGRES_CONTAINER_PORT,
	MARIADB_IMAGE,
	MARIADB_CONTAINER_PORT,
	MYSQL_IMAGE,
	MYSQL_CONTAINER_PORT,
	COCKROACH_IMAGE,
	COCKROACH_CONTAINER_PORT,
	REDIS_IMAGE,
	REDIS_CONTAINER_PORT,
	VALKEY_IMAGE,
	VALKEY_CONTAINER_PORT
} from '../constants'
import type {
	DockerCreateDatabaseContainer,
	DockerEnvVar,
	DockerHealthCheck,
	DockerPortBinding
} from '@studio/lib/bindings'
import type {
	DatabaseContainerConfig,
	PostgresContainerConfig,
	DockerContainer,
	CreateContainerResult,
	ContainerActionResult,
	RemoveContainerOptions,
	ContainerTerminalHandlers,
	ContainerTerminalSession
} from '../types'
import { validateContainerName, generateVolumeName } from '../utilities/container-naming'
import {
	checkDockerAvailability as clientCheckDocker,
	listContainers,
	getContainerDetails,
	startContainer as clientStartContainer,
	stopContainer as clientStopContainer,
	restartContainer as clientRestartContainer,
	removeContainer as clientRemoveContainer,
	pullImage,
	imageExists,
	createContainer,
	getContainerLogs as clientGetLogs,
	streamContainerLogs as clientStream,
	openContainerTerminal as clientOpenTerminal,
	copyToContainer,
	execCommand
} from './docker-client'
import * as demoService from './demo-service'

const isTauri =
	typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window)

export async function createPostgresContainer(
	config: PostgresContainerConfig
): Promise<CreateContainerResult> {
	return createDatabaseContainer(config)
}

export async function createDatabaseContainer(
	config: DatabaseContainerConfig
): Promise<CreateContainerResult> {
	if (!isTauri) return demoService.createDatabaseContainer(config)

	const validation = validateContainerName(config.name)
	if (!validation.valid) {
		return { success: false, error: validation.error }
	}

	const availability = await clientCheckDocker()
	if (!availability.available) {
		return { success: false, error: availability.error }
	}

	const databaseConfig = getDatabaseImageConfig(config)
	const { image, imageTag, displayName } = databaseConfig
	const hasImage = await imageExists(image, imageTag)

	if (!hasImage) {
		try {
			await pullImage(image, imageTag)
		} catch (error) {
			return {
				success: false,
				error: `Failed to pull ${displayName} image: ${
					error instanceof Error ? error.message : String(error)
				}`
			}
		}
	}

	const spec = buildCreateContainerSpec(config, databaseConfig)

	try {
		const result = await createContainer(spec)

		if (result.exitCode !== 0) {
			return { success: false, error: result.stderr || 'Failed to create container' }
		}

		const containerId = result.stdout.trim()

		try {
			await clientStartContainer(containerId)
		} catch (error) {
			return {
				success: false,
				error:
					error instanceof Error && error.message
						? error.message
						: 'Container created but failed to start'
			}
		}

		return { success: true, containerId }
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : 'Unknown error creating container'
		}
	}
}

type DatabaseImageConfig = {
	image: string
	imageTag: string
	displayName: string
	env: DockerEnvVar[]
	ports: DockerPortBinding[]
	healthCheck: DockerHealthCheck
	command?: string[]
}

function env(entries: Array<[string, string]>): DockerEnvVar[] {
	return entries.map(function ([key, value]) {
		return { key, value }
	})
}

function port(hostPort: number, containerPort: number, hostIp: string | null = null) {
	return { host_ip: hostIp, host_port: hostPort, container_port: containerPort }
}

function healthCheck(
	command: string,
	intervalSecs: number,
	timeoutSecs: number,
	retries: number,
	startPeriodSecs: number | null = null
): DockerHealthCheck {
	return {
		command,
		interval_secs: intervalSecs,
		timeout_secs: timeoutSecs,
		retries,
		start_period_secs: startPeriodSecs
	}
}

// CockroachDB publishes its images under `v`-prefixed tags (e.g. `v25.1.1`).
// The UI stores the bare version (`25.1.1`), so prepend `v` unless it's already
// there or a non-numeric tag like `latest` was supplied.
function normalizeCockroachTag(tag: string): string {
	return /^\d/.test(tag) ? `v${tag}` : tag
}

export function getDatabaseImageConfig(config: DatabaseContainerConfig): DatabaseImageConfig {
	switch (config.provider) {
		case 'mariadb':
			return {
				image: MARIADB_IMAGE,
				imageTag: config.mariadbVersion || '11.4',
				displayName: 'MariaDB',
				env: env([
					['MARIADB_ROOT_PASSWORD', config.password],
					['MARIADB_ROOT_HOST', '%'],
					['MARIADB_DATABASE', config.database],
					...(config.user && config.user !== 'root'
						? ([
								['MARIADB_USER', config.user],
								['MARIADB_PASSWORD', config.password]
							] as Array<[string, string]>)
						: [])
				]),
				ports: [port(config.hostPort, MARIADB_CONTAINER_PORT)],
				healthCheck: healthCheck(
					'mariadb-admin ping -uroot -p${MARIADB_ROOT_PASSWORD}',
					5,
					5,
					5,
					20
				)
			}
		case 'mysql':
			return {
				image: MYSQL_IMAGE,
				imageTag: config.mysqlVersion || '8.4',
				displayName: 'MySQL',
				env: env([
					['MYSQL_ROOT_PASSWORD', config.password],
					['MYSQL_DATABASE', config.database],
					...(config.user && config.user !== 'root'
						? ([
								['MYSQL_USER', config.user],
								['MYSQL_PASSWORD', config.password]
							] as Array<[string, string]>)
						: [])
				]),
				ports: [port(config.hostPort, MYSQL_CONTAINER_PORT)],
				healthCheck: healthCheck(
					'mysqladmin ping -uroot -p${MYSQL_ROOT_PASSWORD}',
					5,
					5,
					5,
					20
				)
			}
		case 'cockroach':
			return {
				image: COCKROACH_IMAGE,
				// CockroachDB image tags require a leading `v` (e.g. `v25.1.1`); the
				// version stored from the UI omits it, so normalize here or the pull 404s.
				imageTag: normalizeCockroachTag(config.cockroachVersion || '25.1.1'),
				displayName: 'CockroachDB',
				env: [],
				ports: [
					port(config.hostPort, COCKROACH_CONTAINER_PORT),
					port(config.hostPort + 1, 8080)
				],
				healthCheck: healthCheck(
					'cockroach sql --insecure --host=127.0.0.1:26257 -e "SELECT 1"',
					5,
					5,
					10,
					25
				),
				command: [
					'start-single-node',
					'--insecure',
					// CockroachDB v24+ rejects an explicit `0.0.0.0` host in --listen-addr;
					// an empty host (`:port`) binds all interfaces and is accepted.
					'--listen-addr=:26257',
					'--http-addr=:8080',
					'--store=/cockroach-data'
				]
			}
		case 'redis':
			return {
				image: REDIS_IMAGE,
				imageTag: config.redisVersion || '7-alpine',
				displayName: 'Redis',
				env: [],
				ports: [port(config.hostPort, REDIS_CONTAINER_PORT, '127.0.0.1')],
				healthCheck: healthCheck('redis-cli ping', 5, 3, 5),
				command: ['redis-server', '--appendonly', 'yes']
			}
		case 'valkey':
			return {
				image: VALKEY_IMAGE,
				imageTag: config.valkeyVersion || '8-alpine',
				displayName: 'Valkey',
				env: [],
				ports: [port(config.hostPort, VALKEY_CONTAINER_PORT, '127.0.0.1')],
				healthCheck: healthCheck('valkey-cli ping', 5, 3, 5),
				command: ['valkey-server', '--appendonly', 'yes']
			}
		case 'postgres':
		default:
			return {
				image: POSTGRES_IMAGE,
				imageTag: config.postgresVersion || '16',
				displayName: 'PostgreSQL',
				env: env([
					['POSTGRES_USER', config.user],
					['POSTGRES_PASSWORD', config.password],
					['POSTGRES_DB', config.database]
				]),
				ports: [port(config.hostPort, POSTGRES_CONTAINER_PORT)],
				healthCheck: healthCheck(
					'pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}',
					5,
					5,
					5,
					10
				)
			}
	}
}

export function buildCreateContainerSpec(
	config: DatabaseContainerConfig,
	databaseConfig: DatabaseImageConfig
): DockerCreateDatabaseContainer {
	return {
		name: config.name,
		image: databaseConfig.image,
		tag: databaseConfig.imageTag,
		env: databaseConfig.env,
		ports: databaseConfig.ports,
		health_check: databaseConfig.healthCheck,
		volume: config.ephemeral
			? null
			: {
					name: config.volumeName || generateVolumeName(config.name),
					container_path: getDatabaseVolumePath(config.provider)
				},
		cpus: config.cpuLimit || null,
		memory_mb: config.memoryLimitMb || null,
		project_name: config.projectName || null,
		compose_path: config.composePath || null,
		command: databaseConfig.command ?? []
	}
}

export function getDatabaseVolumePath(provider: DatabaseContainerConfig['provider']): string {
	switch (provider) {
		case 'mariadb':
		case 'mysql':
			return '/var/lib/mysql'
		case 'cockroach':
			return '/cockroach-data'
		case 'redis':
		case 'valkey':
			return '/data'
		case 'postgres':
		default:
			return '/var/lib/postgresql/data'
	}
}

export async function performContainerAction(
	containerId: string,
	action: 'start' | 'stop' | 'restart'
): Promise<ContainerActionResult> {
	if (!isTauri) return demoService.performContainerAction(containerId, action)

	try {
		switch (action) {
			case 'start':
				await clientStartContainer(containerId)
				break
			case 'stop':
				await clientStopContainer(containerId)
				break
			case 'restart':
				await clientRestartContainer(containerId)
				break
		}
		return { success: true }
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : `Failed to ${action} container`
		}
	}
}

export async function deleteContainer(
	containerId: string,
	options: RemoveContainerOptions = { removeVolumes: false, force: true }
): Promise<ContainerActionResult> {
	if (!isTauri) return demoService.deleteContainer(containerId, options)

	try {
		await clientRemoveContainer(containerId, {
			force: options.force,
			removeVolumes: options.removeVolumes
		})
		return { success: true }
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : 'Failed to remove container'
		}
	}
}

export async function getContainers(
	showAll: boolean = true,
	showExternal: boolean = false
): Promise<DockerContainer[]> {
	if (!isTauri) return demoService.getContainers(showAll, showExternal)

	const containers = await listContainers(showAll, !showExternal)

	return containers.sort(function (a, b) {
		if (a.origin === 'managed' && b.origin !== 'managed') return -1
		if (a.origin !== 'managed' && b.origin === 'managed') return 1
		return b.createdAt - a.createdAt
	})
}

export async function getContainer(containerId: string): Promise<DockerContainer | null> {
	if (!isTauri) return demoService.getContainer(containerId)
	return getContainerDetails(containerId)
}

export async function waitForHealthy(
	containerId: string,
	timeoutMs: number = 30000,
	intervalMs: number = 1000
): Promise<boolean> {
	if (!isTauri) return demoService.waitForHealthy(containerId, timeoutMs, intervalMs)

	const startTime = Date.now()

	while (Date.now() - startTime < timeoutMs) {
		const container = await getContainerDetails(containerId)

		if (container?.health === 'healthy') {
			return true
		}

		if (container?.health === 'unhealthy') {
			return false
		}

		if (container?.state !== 'running') {
			return false
		}

		await sleep(intervalMs)
	}

	return false
}

function sleep(ms: number): Promise<void> {
	return new Promise(function (resolve) {
		setTimeout(resolve, ms)
	})
}

export async function checkDockerAvailability() {
	if (!isTauri) return demoService.checkDockerAvailability()
	return clientCheckDocker()
}

export async function getContainerLogs(
	containerId: string,
	options?: { tail?: number; since?: string }
): Promise<string> {
	if (!isTauri) return demoService.getContainerLogs(containerId, options)
	return clientGetLogs(containerId, options)
}

export async function streamContainerLogs(
	containerId: string,
	onLog: (line: string) => void,
	onError: (error: string) => void,
	tail: number = 100
): Promise<() => void> {
	if (!isTauri) return demoService.streamContainerLogs(containerId, onLog, onError, tail)
	return clientStream(containerId, onLog, onError, tail)
}

export async function openContainerTerminal(
	containerId: string,
	handlers: ContainerTerminalHandlers
): Promise<ContainerTerminalSession> {
	if (!isTauri) return demoService.openContainerTerminal(containerId, handlers)
	return clientOpenTerminal(containerId, handlers)
}

const SEED_FILE_PATH = '/tmp/seed.sql'

/**
 * @name chooseSeedFile
 * @description Lets the user pick a SQL file in a native dialog and copies it into the container, ready for seedDatabase. Returns null when the dialog is cancelled.
 * @example
 * const file = await chooseSeedFile(container.id)
 */
export async function chooseSeedFile(
	containerId: string
): Promise<{ name: string; sizeBytes: number } | null> {
	if (!isTauri) return demoService.chooseSeedFile(containerId)
	return copyToContainer(containerId, SEED_FILE_PATH, ['sql'])
}

export async function seedDatabase(
	containerId: string,
	connectionConfig: {
		provider?: DatabaseContainerConfig['provider']
		user: string
		password?: string
		database: string
	}
): Promise<{ success: boolean; error?: string }> {
	if (!isTauri) return demoService.seedDatabase(containerId, connectionConfig)

	try {
		const result = await executeSeedCommand(containerId, connectionConfig, SEED_FILE_PATH)

		if (result.exitCode !== 0) {
			throw new Error(result.stderr || 'Failed to execute SQL seed file')
		}

		await execCommand(containerId, ['rm', SEED_FILE_PATH])

		return { success: true }
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : 'Unknown error during seeding'
		}
	}
}

async function executeSeedCommand(
	containerId: string,
	connectionConfig: {
		provider?: DatabaseContainerConfig['provider']
		user: string
		password?: string
		database: string
	},
	targetPath: string
) {
	switch (connectionConfig.provider) {
		case 'mariadb':
		case 'mysql':
			// MariaDB images ship the `mariadb` client; MySQL images ship `mysql`.
			return execCommand(
				containerId,
				[
					connectionConfig.provider === 'mysql' ? 'mysql' : 'mariadb',
					'-u',
					connectionConfig.user,
					connectionConfig.password ? `-p${connectionConfig.password}` : '',
					connectionConfig.database,
					'-e',
					`source ${targetPath}`
				].filter(Boolean) as string[]
			)
		case 'cockroach':
			return execCommand(containerId, [
				'cockroach',
				'sql',
				'--insecure',
				'--host=127.0.0.1:26257',
				'--database',
				connectionConfig.database,
				'-f',
				targetPath
			])
		case 'postgres':
		default:
			return execCommand(containerId, [
				'psql',
				'-v',
				'ON_ERROR_STOP=1',
				'-U',
				connectionConfig.user,
				'-d',
				connectionConfig.database,
				'-f',
				targetPath
			])
	}
}
