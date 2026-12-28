import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
	allowRecording,
	declineRecording,
	recordingState,
	sendRecording,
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
