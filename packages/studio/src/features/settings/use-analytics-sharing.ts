import { useCallback, useEffect, useState } from 'react'
import { isAnalyticsOptedOut, optInAnalytics, optOutAnalytics } from '@studio/features/analytics'

const SHARING_CHANGE_EVENT = 'dora-analytics-sharing-change'

function readSharing() {
	return !isAnalyticsOptedOut()
}

export function useAnalyticsSharing() {
	const [sharing, setSharingState] = useState(readSharing)

	useEffect(() => {
		function sync() {
			setSharingState(readSharing())
		}
		window.addEventListener(SHARING_CHANGE_EVENT, sync)
		return () => window.removeEventListener(SHARING_CHANGE_EVENT, sync)
	}, [])

	const setSharing = useCallback((next: boolean) => {
		if (next) optInAnalytics()
		else optOutAnalytics()
		setSharingState(readSharing())
		window.dispatchEvent(new CustomEvent(SHARING_CHANGE_EVENT))
	}, [])

	return { sharing, setSharing }
}
