'use client'

import { StudioApp, createAnalyticsConfig, prepareStudio } from '@dora/studio'
import { useEffect, useState } from 'react'

import { setAnalyticsOptOut } from '@/core/analytics/opt-out'

const analyticsConfig = createAnalyticsConfig({
    environment: process.env.NODE_ENV,
    enabled: process.env.NEXT_PUBLIC_ANALYTICS_ENABLED !== 'false',
    remcostoeten: {
        enabled: true,
        projectId:
            process.env.NEXT_PUBLIC_ANALYTICS_PROJECT_ID ?? 'dora-landing',
        ingestUrl:
            process.env.NEXT_PUBLIC_ANALYTICS_INGEST_URL ??
            'https://ingestion.remcostoeten.nl'
    },
    vercel: {
        enabled: false,
        trackCustomEvents: false
    },
    onOptOutChange: setAnalyticsOptOut
})

export async function loadAppClient() {
    await prepareStudio()
    return AppClient
}

function AppClient() {
    const [visible, setVisible] = useState(false)

    useEffect(() => {
        const frame = requestAnimationFrame(() => setVisible(true))
        return () => cancelAnimationFrame(frame)
    }, [])

    return (
        <div className="studio-mount" data-visible={visible}>
            <StudioApp
                forceMock
                basename="/app"
                analyticsConfig={analyticsConfig}
            />
        </div>
    )
}
