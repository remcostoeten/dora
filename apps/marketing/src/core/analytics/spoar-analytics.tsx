'use client'

import { createAnalytics } from '@spoar/sdk'
import {
    botSignals,
    errors,
    outboundLinks,
    speedInsights
} from '@spoar/sdk/plugins'
import { useEffect } from 'react'

import { startSpoar } from '@/core/analytics/opt-out'

export function SpoarAnalytics() {
    useEffect(() => {
        if (
            process.env.NODE_ENV !== 'production' ||
            process.env.NEXT_PUBLIC_ANALYTICS_ENABLED === 'false'
        )
            return
        return startSpoar(
            createAnalytics({
                project: 'doradb.app',
                key: 'pk_live_a1722bdf0e888978',
                endpoint: '/_ra',
                release: process.env.NEXT_PUBLIC_SPOAR_RELEASE,
                autostart: false,
                plugins: [
                    botSignals(),
                    errors(),
                    outboundLinks(),
                    speedInsights()
                ]
            })
        )
    }, [])
    return null
}
