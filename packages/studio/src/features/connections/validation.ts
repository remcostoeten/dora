import { z } from 'zod'

import { getSourceCaps } from './source-caps'
import type { DatabaseType } from './types'

const baseConnectionSchema = z.object({
	name: z.string().min(1, 'Connection name is required').max(100, 'Name is too long')
})

export const sqliteConnectionSchema = baseConnectionSchema.extend({
	type: z.literal('sqlite'),
	url: z.string().min(1, 'Database file path is required')
})

export const duckdbConnectionSchema = baseConnectionSchema.extend({
	type: z.literal('duckdb'),
	url: z.string().min(1, 'Database file path is required')
})

export const libsqlConnectionSchema = baseConnectionSchema.extend({
	type: z.literal('libsql'),
	url: z
		.string()
		.min(1, 'Database URL is required')
		.refine(
			(val) =>
				val.startsWith('libsql://') ||
				val.startsWith('https://') ||
				val.startsWith('http://'),
			'URL must start with libsql://, https://, or http://'
		),
	authToken: z.string().optional()
})

const POSTGRES_URL_SCHEMES = ['postgres://', 'postgresql://', 'ecto://']

function isPostgresUrl(value: string): boolean {
	return POSTGRES_URL_SCHEMES.some((scheme) => value.startsWith(scheme))
}

export const postgresConnectionStringSchema = baseConnectionSchema.extend({
	type: z.literal('postgres'),
	url: z
		.string()
		.min(1, 'Connection string is required')
		.refine(isPostgresUrl, 'Invalid connection string format')
})

export const cockroachConnectionStringSchema = baseConnectionSchema.extend({
	type: z.literal('cockroach'),
	url: z
		.string()
		.min(1, 'Connection string is required')
		.refine(
			(val) => val.startsWith('postgres://') || val.startsWith('postgresql://'),
			'Invalid connection string format'
		)
})

export const mysqlConnectionStringSchema = baseConnectionSchema.extend({
	type: z.literal('mysql'),
	url: z
		.string()
		.min(1, 'Connection string is required')
		.refine((val) => val.startsWith('mysql://'), 'Invalid connection string format')
})

export const mariadbConnectionStringSchema = baseConnectionSchema.extend({
	type: z.literal('mariadb'),
	url: z
		.string()
		.min(1, 'Connection string is required')
		.refine((val) => val.startsWith('mysql://'), 'Invalid connection string format')
})

export const mssqlConnectionStringSchema = baseConnectionSchema.extend({
	type: z.literal('mssql'),
	url: z
		.string()
		.min(1, 'Connection string is required')
		.refine(
			(val) => val.startsWith('sqlserver://') || val.startsWith('mssql://'),
			'Invalid connection string format'
		)
})

export const connectionFieldsSchema = baseConnectionSchema.extend({
	type: z.enum(['postgres', 'cockroach', 'mysql', 'mariadb', 'mssql']),
	host: z.string().min(1, 'Host is required'),
	port: z
		.number()
		.int()
		.min(1, 'Port must be positive')
		.max(65535, 'Port must be less than 65536'),
	user: z.string().min(1, 'Username is required'),
	password: z.string().optional(),
	database: z.string().min(1, 'Database name is required'),
	ssl: z.boolean().optional(),
	poolerMode: z.boolean().optional()
})

export const sshTunnelSchema = z
	.object({
		enabled: z.literal(true),
		host: z.string().min(1, 'SSH host is required'),
		port: z.number().int().min(1).max(65535).default(22),
		username: z.string().min(1, 'SSH username is required'),
		authMethod: z.enum(['password', 'keyfile']),
		password: z.string().optional(),
		privateKeyPath: z.string().optional(),
		hostKeyFingerprint: z
			.string()
			.trim()
			.refine(
				(value) => value.length === 0 || /^SHA256:[A-Za-z0-9+/]+={0,2}$/.test(value),
				'Host key fingerprint must use the SHA256:… OpenSSH format'
			)
			.optional()
	})
	.refine(
		(data) => {
			if (data.authMethod === 'password') {
				return !!data.password
			}
			if (data.authMethod === 'keyfile') {
				return !!data.privateKeyPath
			}
			return true
		},
		{
			message: 'Password or private key is required based on auth method',
			path: ['password']
		}
	)

export type ValidationResult = {
	success: boolean
	error?: string
	field?: string
}

// Validate connection based on type and mode
export function validateConnection(
	formData: Record<string, unknown>,
	useConnectionString: boolean
): ValidationResult {
	try {
		const type = formData.type as string
		const supportsSshTunnel = getSourceCaps({
			type: (type as DatabaseType) || 'postgres',
			fileSources: formData.fileSources as string[] | undefined,
			url: formData.url as string | undefined
		}).supportsSshTunnel

		// Validate name first
		if (!formData.name || (formData.name as string).trim() === '') {
			return { success: false, error: 'Connection name is required', field: 'name' }
		}

		if (type === 'sqlite') {
			sqliteConnectionSchema.parse(formData)
		} else if (type === 'duckdb') {
			duckdbConnectionSchema.parse(formData)
		} else if (type === 'libsql') {
			libsqlConnectionSchema.parse(formData)
		} else if (
			type === 'postgres' ||
			type === 'cockroach' ||
			type === 'mysql' ||
			type === 'mariadb' ||
			type === 'mssql'
		) {
			if (useConnectionString) {
				if (type === 'mssql') {
					mssqlConnectionStringSchema.parse(formData)
				} else if (type === 'postgres') {
					postgresConnectionStringSchema.parse(formData)
				} else if (type === 'cockroach') {
					cockroachConnectionStringSchema.parse(formData)
				} else {
					if (type === 'mysql') {
						mysqlConnectionStringSchema.parse(formData)
					} else {
						mariadbConnectionStringSchema.parse(formData)
					}
				}
			} else {
				connectionFieldsSchema.parse(formData)
			}

			if (supportsSshTunnel && formData.sshConfig && typeof formData.sshConfig === 'object') {
				const sshConfig = formData.sshConfig as Record<string, unknown>
				if (sshConfig.enabled === true) {
					const ssh = sshTunnelSchema.safeParse(sshConfig)
					if (!ssh.success) {
						const issue = ssh.error.issues[0]
						return {
							success: false,
							error: issue.message,
							field: `ssh.${String(issue.path[0] ?? 'host')}`
						}
					}
				}
			}
		}

		return { success: true }
	} catch (error) {
		if (error instanceof z.ZodError) {
			const firstError = error.issues[0]
			return {
				success: false,
				error: firstError.message,
				field: firstError.path[0] as string
			}
		}
		return { success: false, error: 'Validation failed' }
	}
}

// Get field-specific error if any
export function getFieldError(
	formData: Record<string, unknown>,
	field: string,
	useConnectionString: boolean
): string | undefined {
	const result = validateConnection(formData, useConnectionString)
	if (!result.success && result.field === field) {
		return result.error
	}
	return undefined
}
