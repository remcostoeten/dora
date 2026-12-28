import type { SpoarClient } from '@/core/analytics/opt-out'

export type RecordingClient = Pick<SpoarClient, 'consent' | 'isOptedOut'>

export type RecordingState = 'ask' | 'on' | 'off'

const DECLINED_KEY = 'replay-declined'
const listeners = new Set<() => void>()
let declinedNow = false

function notify() {
    for (const listener of listeners) listener()
}

function store() {
    try {
        localStorage.setItem(DECLINED_KEY, '1')
    } catch {
        return
    }
}

/**
 * @name recordingDeclined
 * @description True after a no or a stop in this browser, and wherever storage cannot be read.
 *
 * @example
 * const plugins = recordingDeclined() ? [] : [replay({ fetch: sendRecording })]
 */
export function recordingDeclined() {
    try {
        return declinedNow || localStorage.getItem(DECLINED_KEY) !== null
    } catch {
        return true
    }
}

/**
 * @name recordingState
 * @description Whether to ask the visitor, whether recording is on, or neither.
 *
 * @example
 * if (recordingState(client) === 'ask') showPrompt()
 */
export function recordingState(client: RecordingClient): RecordingState {
    if (client.isOptedOut() || recordingDeclined()) return 'off'
    const status = client.consent.status()
    if (status === 'granted') return 'on'
    if (status === 'denied' || navigator.doNotTrack === '1') return 'off'
    if (
        'globalPrivacyControl' in navigator &&
        navigator.globalPrivacyControl === true
    )
        return 'off'
    return 'ask'
}

/**
 * @name subscribeRecording
 * @description Calls the listener when the recording choice changes, here or in another tab.
 *
 * @example
 * useSyncExternalStore(subscribeRecording, () => recordingState(client), () => 'off')
 */
export function subscribeRecording(listener: () => void) {
    // Spoar may handle the same storage event after this listener, so read it on the next task.
    function onStorage() {
        setTimeout(listener)
    }
    listeners.add(listener)
    window.addEventListener('storage', onStorage)
    return () => {
        listeners.delete(listener)
        window.removeEventListener('storage', onStorage)
    }
}

/**
 * @name allowRecording
 * @description Records visits from now on.
 *
 * @example
 * allowRecording(client)
 */
export function allowRecording(client: RecordingClient) {
    client.consent.grant()
    notify()
}

/**
 * @name declineRecording
 * @description Says no or stops, without `consent.revoke()`, which would also stop usage statistics.
 *
 * @example
 * declineRecording()
 */
export function declineRecording() {
    declinedNow = true
    store()
    notify()
}

/**
 * @name sendRecording
 * @description Uploads a chunk, or refuses it after a stop so the recorder ends without sending.
 *
 * @example
 * replay({ fetch: sendRecording })
 */
export function sendRecording(...request: Parameters<typeof fetch>) {
    if (recordingDeclined())
        return Promise.resolve(new Response(null, { status: 403 }))
    return fetch(...request)
}
