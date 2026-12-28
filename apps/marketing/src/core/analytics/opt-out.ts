import type { createAnalytics } from '@spoar/sdk'
import posthog from 'posthog-js'

const OPT_OUT_KEY = '__analytics_opt_out'

export type SpoarClient = ReturnType<typeof createAnalytics>

let spoar: SpoarClient | null = null
const listeners = new Set<() => void>()

function setSpoar(client: SpoarClient | null) {
    spoar = client
    for (const listener of listeners) listener()
}

/**
 * @name subscribeSpoar
 * @description Calls the listener when the running Spoar client starts or stops.
 *
 * @example
 * useSyncExternalStore(subscribeSpoar, getSpoar, () => null)
 */
export function subscribeSpoar(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/**
 * @name getSpoar
 * @description The running Spoar client, or null before it starts.
 *
 * @example
 * getSpoar()?.consent.status()
 */
export function getSpoar(): SpoarClient | null {
    return spoar
}

/**
 * @name hasOptedOut
 * @description Tells whether the visitor turned off usage data in the demo's settings.
 *
 * @example
 * if (!hasOptedOut()) startPostHog()
 */
export function hasOptedOut(): boolean {
    try {
        return localStorage.getItem(OPT_OUT_KEY) === 'true'
    } catch {
        return false
    }
}

/**
 * @name startPostHog
 * @description Initialises PostHog with the site's settings.
 *
 * @example
 * startPostHog()
 */
export function startPostHog(): void {
    posthog.init(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN!, {
        api_host: '/ingest',
        ui_host: 'https://us.posthog.com',
        defaults: '2026-01-30',
        capture_exceptions: true,
        debug: process.env.NODE_ENV === 'development'
    })
}

/**
 * @name startSpoar
 * @description Starts a Spoar client that was created with `autostart: false`, after copying the opt-out to it. Returns a function that shuts it down.
 *
 * @example
 * useEffect(() => startSpoar(createAnalytics({ project, key, autostart: false })), [])
 */
export function startSpoar(client: SpoarClient): () => void {
    // Spoar deletes every `__analytics_*` key on start unless it is opted out itself.
    if (hasOptedOut()) client.optOut()
    client.start()
    setSpoar(client)
    return () => {
        if (spoar === client) setSpoar(null)
        void client.shutdown()
    }
}

/**
 * @name setAnalyticsOptOut
 * @description Stops or resumes PostHog and Spoar on this device.
 *
 * @example
 * setAnalyticsOptOut(true)
 */
export function setAnalyticsOptOut(optedOut: boolean): void {
    if (optedOut) {
        if (posthog.__loaded) posthog.opt_out_capturing()
        spoar?.optOut()
        return
    }
    if (!posthog.__loaded) startPostHog()
    if (posthog.__loaded) posthog.opt_in_capturing({ captureEventName: false })
    spoar?.optIn()
}
