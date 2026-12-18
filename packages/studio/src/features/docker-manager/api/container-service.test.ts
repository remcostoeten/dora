import { describe, expect, it } from 'vitest'
import type { RedisContainerConfig, ValkeyContainerConfig } from '../types'
import {
	buildCreateContainerSpec,
	getDatabaseImageConfig,
	getDatabaseVolumePath
} from './container-service'

function redisConfig(overrides: Partial<RedisContainerConfig> = {}): RedisContainerConfig {
	return {
		provider: 'redis',
		name: 'dora_redis',
		hostPort: 6379,
		ephemeral: false,
		volumeName: 'dora_redis_data',
		redisVersion: '7-alpine',
		...overrides
	}
}

function valkeyConfig(overrides: Partial<ValkeyContainerConfig> = {}): ValkeyContainerConfig {
	return {
		provider: 'valkey',
		name: 'dora_valkey',
		hostPort: 6380,
		ephemeral: false,
		volumeName: 'dora_valkey_data',
		valkeyVersion: '8-alpine',
		...overrides
	}
}

describe('key-value container templates', function () {
	it('builds a persistent Redis container with AOF and a health check', function () {
		const config = redisConfig()
		const imageConfig = getDatabaseImageConfig(config)
		const spec = buildCreateContainerSpec(config, imageConfig)

		expect(imageConfig).toMatchObject({
			image: 'redis',
			imageTag: '7-alpine',
			displayName: 'Redis',
			command: ['redis-server', '--appendonly', 'yes']
		})
		expect(spec).toMatchObject({
			image: 'redis',
			tag: '7-alpine',
			ports: [{ host_ip: '127.0.0.1', host_port: 6379, container_port: 6379 }],
			health_check: { command: 'redis-cli ping' },
			volume: { name: 'dora_redis_data', container_path: '/data' },
			command: ['redis-server', '--appendonly', 'yes']
		})
	})

	it('builds a persistent Valkey container with its native CLI health check', function () {
		const config = valkeyConfig()
		const imageConfig = getDatabaseImageConfig(config)
		const spec = buildCreateContainerSpec(config, imageConfig)

		expect(imageConfig).toMatchObject({
			image: 'valkey/valkey',
			imageTag: '8-alpine',
			displayName: 'Valkey',
			command: ['valkey-server', '--appendonly', 'yes']
		})
		expect(spec).toMatchObject({
			image: 'valkey/valkey',
			tag: '8-alpine',
			ports: [{ host_ip: '127.0.0.1', host_port: 6380, container_port: 6379 }],
			health_check: { command: 'valkey-cli ping' },
			volume: { name: 'dora_valkey_data', container_path: '/data' },
			command: ['valkey-server', '--appendonly', 'yes']
		})
	})

	it('does not mount a data volume for an explicitly ephemeral template', function () {
		const config = redisConfig({ ephemeral: true })
		const imageConfig = getDatabaseImageConfig(config)
		const spec = buildCreateContainerSpec(config, imageConfig)

		expect(spec.volume).toBeNull()
		expect(getDatabaseVolumePath('redis')).toBe('/data')
		expect(getDatabaseVolumePath('valkey')).toBe('/data')
	})
})
