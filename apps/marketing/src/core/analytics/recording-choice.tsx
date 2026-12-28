'use client'

import { useState, useSyncExternalStore } from 'react'

import { getSpoar, subscribeSpoar } from '@/core/analytics/opt-out'
import {
    declineRecording,
    recordingState,
    subscribeRecording
} from '@/core/analytics/recording-consent'

export function RecordingChoice() {
    const client = useSyncExternalStore(subscribeSpoar, getSpoar, () => null)
    const state = useSyncExternalStore(
        subscribeRecording,
        () => (client ? recordingState(client) : 'off'),
        () => 'off'
    )
    const [stopped, setStopped] = useState(false)

    if (stopped) return <p role="status">Recording is off in this browser.</p>
    if (state !== 'on') return null

    return (
        <p>
            <button
                type="button"
                className="h-8 cursor-pointer rounded-md border border-border px-3 text-sm text-foreground outline-none transition-colors duration-150 hover:bg-foreground/8 focus-visible:bg-foreground/10"
                onClick={() => {
                    declineRecording()
                    setStopped(true)
                }}
            >
                Stop recording my visits
            </button>
        </p>
    )
}
