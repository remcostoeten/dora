import { describe, expect, it } from 'vitest'
import { isConnectionUnavailableError, mapConnectionError } from './error-messages'

describe('mapConnectionError', () => {
	it('keeps the advice for a connection that cannot be decrypted', () => {
		const advice = 'Cannot decrypt this connection. Unlock your keyring and try again.'
		expect(mapConnectionError(`Connection failed: ${advice}`)).toBe(advice)
	})
})

describe('isConnectionUnavailableError', () => {
	it('recognises a dead backend connection', () => {
		expect(isConnectionUnavailableError('Postgres connection not active')).toBe(true)
		expect(isConnectionUnavailableError(new Error('Could not connect to this database'))).toBe(
			true
		)
		expect(isConnectionUnavailableError('connection refused (os error 111)')).toBe(true)
		expect(
			isConnectionUnavailableError(
				new Error('Could not connect to this database: Access denied for user')
			)
		).toBe(true)
	})

	it('recognises an unusable connection string', () => {
		expect(
			isConnectionUnavailableError(
				'Failed to parse connection string: <unparseable connection string redacted>'
			)
		).toBe(true)
		expect(isConnectionUnavailableError(new Error('invalid connection string'))).toBe(true)
	})

	it('leaves operation-level failures alone', () => {
		expect(isConnectionUnavailableError('syntax error at or near "SELCT"')).toBe(false)
		expect(isConnectionUnavailableError(new Error('permission denied for table users'))).toBe(
			false
		)
		expect(isConnectionUnavailableError(null)).toBe(false)
		expect(isConnectionUnavailableError(undefined)).toBe(false)
	})
})
