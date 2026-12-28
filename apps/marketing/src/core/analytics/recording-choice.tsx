'use client'

import { useState, useSyncExternalStore } from 'react'

import { getSpoar, subscribeSpoar } from '@/core/analytics/opt-out'

export function RecordingChoice() {
    const client = useSyncExternalStore(subscribeSpoar, getSpoar, () => null)
    const [stopped, setStopped] = useState(false)

    if (stopped)
        return (
            <p role="status">
                Recording is off in this browser, and so are Spoar&apos;s visit
                statistics.
            </p>
        )
    if (client?.consent.status() !== 'granted') return null

    return (
        <p>
            <button
                type="button"
                className="h-8 cursor-pointer rounded-md border border-border px-3 text-sm text-foreground outline-none transition-colors duration-150 hover:bg-foreground/8 focus-visible:bg-foreground/10"
                onClick={() => {
                    client.consent.revoke()
                    setStopped(true)
                }}
            >
                Stop recording my visits
            </button>
        </p>
    )
}
