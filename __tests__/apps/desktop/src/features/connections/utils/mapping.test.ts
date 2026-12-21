import { describe, expect, it } from 'vitest'
import type { Connection } from '@/features/connections/types'
import {
	backendToFrontendConnection,
	frontendToBackendDatabaseInfo,
	frontendToBackendSshConfig
} from '@/features/connections/utils/mapping'

describe('an unreadable connection', function () {
	it.each(['Postgres', 'CockroachDB', 'MySQL', 'MariaDB', 'Mssql'] as const)(
		'maps an empty %s endpoint to a blank host',
		function (engine) {
			const details = { connection_string: '', ssh_config: null }
			const connection = backendToFrontendConnection({
				id: 'conn-1',
				name: 'Locked',
				database_type: { [engine]: details },
				connected: false
			} as unknown as Parameters<typeof backendToFrontendConnection>[0])
			expect(connection.host).toBe('')
			expect(connection.url).toBe('')
		}
	)
})

describe('SSH tunnel round-trip', function () {
	it('round-trips Postgres SSH tunnel config from frontend to backend and back', function () {
		const frontendConnection = {
			id: 'conn-1',
			name: 'Prod Postgres',
			type: 'postgres',
			host: 'db.internal',
			port: 5432,
			user: 'app',
			password: 'secret',
			database: 'app_db',
			ssl: true,
			url: undefined,
			authToken: undefined,
			status: 'idle',
			createdAt: Date.now(),
			sshConfig: {
				enabled: true,
				host: 'bastion.example.com',
				port: 22,
				username: 'deploy',
				authMethod: 'keyfile',
				privateKeyPath: '/home/app/.ssh/id_ed25519'
			}
		} as const

		const backendDatabaseInfo = frontendToBackendDatabaseInfo(frontendConnection as any)
		expect(backendDatabaseInfo).toEqual({
			Postgres: {
				connection_string:
					'postgresql://app:secret@db.internal:5432/app_db?sslmode=require',
				ssh_config: {
					host: 'bastion.example.com',
					port: 22,
					username: 'deploy',
					private_key_path: '/home/app/.ssh/id_ed25519',
					password: null,
					host_key_fingerprint: null
				}
			}
		})

		const roundTrippedConnection = backendToFrontendConnection({
			id: 'conn-1',
			name: 'Prod Postgres',
			connected: false,
			database_type: {
				Postgres: {
					connection_string:
						'postgresql://app:secret@db.internal:5432/app_db?sslmode=require',
					ssh_config: {
						host: 'bastion.example.com',
						port: 22,
						username: 'deploy',
						private_key_path: '/home/app/.ssh/id_ed25519',
						password: null
					}
				}
			},
			created_at: Date.now(),
			last_connected_at: null
		} as any)

		expect(roundTrippedConnection.sshConfig).toEqual({
			enabled: true,
			host: 'bastion.example.com',
			port: 22,
			username: 'deploy',
			authMethod: 'keyfile',
			privateKeyPath: '/home/app/.ssh/id_ed25519',
			password: undefined
		})
	})
})

describe('connection mapping', function () {
	it('preserves ssh config for postgres connections', function () {
		const connection = {
			id: 'conn-1',
			name: 'pg',
			type: 'postgres',
			host: 'localhost',
			port: 5432,
			user: 'postgres',
			database: 'postgres',
			sshConfig: {
				enabled: true,
				host: 'jump.example.com',
				port: 22,
				username: 'admin',
				authMethod: 'password',
				password: 'secret'
			}
		} as Connection

		expect(frontendToBackendSshConfig(connection)).toEqual({
			host: 'jump.example.com',
			port: 22,
			username: 'admin',
			private_key_path: null,
			password: 'secret',
			host_key_fingerprint: null
		})

		expect(frontendToBackendDatabaseInfo(connection)).toEqual({
			Postgres: {
				connection_string: 'postgresql://postgres@localhost:5432/postgres',
				ssh_config: {
					host: 'jump.example.com',
					port: 22,
					username: 'admin',
					private_key_path: null,
					password: 'secret',
					host_key_fingerprint: null
				}
			}
		})
	})

	it('preserves ssh config for mysql connections', function () {
		const connection = {
			id: 'conn-2',
			name: 'mysql',
			type: 'mysql',
			host: 'localhost',
			port: 3306,
			user: 'root',
			database: 'dora',
			sshConfig: {
				enabled: true,
				host: 'jump.example.com',
				port: 22,
				username: 'admin',
				authMethod: 'keyfile',
				privateKeyPath: '/keys/id_ed25519'
			}
		} as Connection

		expect(frontendToBackendSshConfig(connection)).toEqual({
			host: 'jump.example.com',
			port: 22,
			username: 'admin',
			private_key_path: '/keys/id_ed25519',
			password: null,
			host_key_fingerprint: null
		})
	})
})
