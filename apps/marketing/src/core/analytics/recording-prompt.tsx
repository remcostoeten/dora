'use client'

import Link from 'next/link'
import { useState, useSyncExternalStore } from 'react'

import { getSpoar, subscribeSpoar } from '@/core/analytics/opt-out'
import {
    canAskToRecord,
    declineRecording
} from '@/core/analytics/recording-consent'

const button =
    'h-8 cursor-pointer rounded-md px-3 text-sm outline-none transition-colors duration-150'

export function RecordingPrompt() {
    const client = useSyncExternalStore(subscribeSpoar, getSpoar, () => null)
    const [answered, setAnswered] = useState(false)

    if (!client || answered || !canAskToRecord(client)) return null

    return (
        <aside
            aria-labelledby="recording-prompt-title"
            className="fixed bottom-4 left-4 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border bg-popover p-4 text-sm text-popover-foreground"
        >
            <h2
                id="recording-prompt-title"
                className="font-medium text-foreground"
            >
                Record your visits?
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
                It helps find broken or confusing parts of this website. Text
                and form fields are masked.{' '}
                <Link
                    href="/privacy"
                    className="underline underline-offset-2 outline-none transition-colors hover:text-foreground focus-visible:text-foreground"
                >
                    Privacy
                </Link>
            </p>
            <div className="mt-3 flex gap-2">
                <button
                    type="button"
                    className={`${button} bg-primary text-primary-foreground hover:bg-primary/85 focus-visible:bg-primary/75`}
                    onClick={() => {
                        client.consent.grant()
                        setAnswered(true)
                    }}
                >
                    Allow recording
                </button>
                <button
                    type="button"
                    className={`${button} text-muted-foreground hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/10 focus-visible:text-foreground`}
                    onClick={() => {
                        declineRecording()
                        setAnswered(true)
                    }}
                >
                    No thanks
                </button>
            </div>
        </aside>
    )
}
