import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAnalytics } from '../../../apps/marketing/node_modules/@spoar/sdk'
import posthog from '../../../apps/marketing/node_modules/posthog-js'
import {
	hasOptedOut,
	setAnalyticsOptOut,
	startSpoar
} from '../../../apps/marketing/src/core/analytics/opt-out'
import {
	isAnalyticsOptedOut,
	optInAnalytics,
	optOutAnalytics,
	setAnalyticsConfig
} from '@studio/features/analytics'

const send = vi.fn(async () => ({
	ok: true as const,
	result: { accepted: 1, duplicates: 0, rejected: [] }
}))

async function loadPage() {
	const client = createAnalytics({
		project: 'doradb.app',
		key: 'pk_test',
		endpoint: '/_ra',
		mode: 'production',
		autostart: false,
		transport: { send }
	})
	const stop = startSpoar(client)
	await client.flush()
	return { client, stop }
}

describe('web demo analytics opt-out', () => {
	beforeEach(() => {
		localStorage.clear()
		sessionStorage.clear()
		send.mockClear()
		vi.spyOn(posthog, 'init').mockImplementation(() => {
			posthog.__loaded = true
			return posthog
		})
		vi.spyOn(posthog, 'opt_out_capturing').mockImplementation(() => {})
		vi.spyOn(posthog, 'opt_in_capturing').mockImplementation(() => {})
		posthog.__loaded = true
		setAnalyticsConfig({ enabled: true, onOptOutChange: setAnalyticsOptOut })
	})

	afterEach(() => {
		posthog.__loaded = false
		setAnalyticsConfig({ enabled: false })
		vi.restoreAllMocks()
	})

	it('survives a reload and keeps every tracker off', async () => {
		const first = await loadPage()
		expect(send).toHaveBeenCalled()
		optOutAnalytics()
		expect(posthog.opt_out_capturing).toHaveBeenCalledOnce()
		expect(first.client.isOptedOut()).toBe(true)
		first.stop()
		send.mockClear()

		for (let reload = 0; reload < 2; reload += 1) {
			const page = await loadPage()
			page.client.track('clicked')
			await page.client.flush()
			page.stop()
		}

		expect(send).not.toHaveBeenCalled()
		expect(isAnalyticsOptedOut()).toBe(true)
		expect(hasOptedOut()).toBe(true)
	})

	it('copies an opt-out that Spoar does not know about yet', async () => {
		const first = await loadPage()
		first.stop()
		localStorage.setItem('__analytics_opt_out', 'true')
		send.mockClear()

		const page = await loadPage()
		page.stop()

		expect(send).not.toHaveBeenCalled()
		expect(hasOptedOut()).toBe(true)
	})

	it('resumes after opting in again, also when PostHog never started', async () => {
		localStorage.setItem('__analytics_opt_out', 'true')
		posthog.__loaded = false
		const page = await loadPage()
		expect(send).not.toHaveBeenCalled()

		optInAnalytics()
		page.client.track('clicked')
		await page.client.flush()
		page.stop()

		expect(posthog.init).toHaveBeenCalledOnce()
		expect(posthog.opt_in_capturing).toHaveBeenCalledOnce()
		expect(send).toHaveBeenCalled()
		expect(hasOptedOut()).toBe(false)
	})
})
