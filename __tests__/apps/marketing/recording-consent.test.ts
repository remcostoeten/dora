import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAnalytics } from '../../../apps/marketing/node_modules/@spoar/sdk'
import {
	allowRecording,
	declineRecording,
	recordingState,
	sendRecording,
	subscribeRecording,
	type RecordingClient
} from '../../../apps/marketing/src/core/analytics/recording-consent'

function fakeClient() {
	let status: 'unset' | 'granted' | 'denied' = 'unset'
	const revoke = vi.fn()
	const client: RecordingClient = {
		consent: {
			grant: () => {
				status = 'granted'
			},
			revoke,
			status: () => status
		},
		isOptedOut: () => false
	}
	return { client, revoke }
}

describe('recording choice', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	it('reads a grant from another tab after Spoar does', async () => {
		const client = createAnalytics({
			project: 'doradb.app',
			key: 'pk_test',
			endpoint: '/_ra',
			mode: 'production',
			autostart: false,
			transport: {
				send: vi.fn(async () => ({
					ok: true as const,
					result: { accepted: 0, duplicates: 0, rejected: [] }
				}))
			}
		})
		const seen: string[] = []
		const unsubscribe = subscribeRecording(() =>
			seen.push(recordingState(client))
		)
		client.start()

		localStorage.setItem('__ra', JSON.stringify({ consent: 'granted' }))
		window.dispatchEvent(new StorageEvent('storage', { key: '__ra' }))
		await new Promise((resolve) => setTimeout(resolve, 5))

		expect(seen).toEqual(['on'])
		unsubscribe()
		await client.shutdown()
	})

	it('stops uploads without revoking consent', async () => {
		const { client, revoke } = fakeClient()
		expect(recordingState(client)).toBe('ask')

		allowRecording(client)
		expect(recordingState(client)).toBe('on')

		declineRecording()
		expect(recordingState(client)).toBe('off')
		expect((await sendRecording('/_ra')).status).toBe(403)
		expect(revoke).not.toHaveBeenCalled()
		expect(client.consent.status()).toBe('granted')
	})
})
