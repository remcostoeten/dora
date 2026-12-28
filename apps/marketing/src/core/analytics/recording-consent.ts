import type { SpoarClient } from '@/core/analytics/opt-out'

type RecordingClient = Pick<SpoarClient, 'consent' | 'isOptedOut'>

const DECLINED_KEY = 'replay-declined'

/**
 * @name canAskToRecord
 * @description True while the visitor has not answered and recording could start: no opt-out, no Do Not Track and no Global Privacy Control.
 *
 * @example
 * if (client && canAskToRecord(client)) showPrompt()
 */
export function canAskToRecord(client: RecordingClient): boolean {
    if (client.consent.status() !== 'unset' || client.isOptedOut()) return false
    if (navigator.doNotTrack === '1') return false
    if (
        'globalPrivacyControl' in navigator &&
        navigator.globalPrivacyControl === true
    )
        return false
    try {
        return localStorage.getItem(DECLINED_KEY) === null
    } catch {
        return false
    }
}

/**
 * @name declineRecording
 * @description Remembers a no without `consent.revoke()`, which would also stop usage statistics.
 *
 * @example
 * declineRecording()
 */
export function declineRecording(): void {
    try {
        localStorage.setItem(DECLINED_KEY, '1')
    } catch {
        return
    }
}
