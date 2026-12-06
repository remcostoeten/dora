import { useCallback, useEffect, useState } from 'react'
import { ZOOM_CHANGE_EVENT, getZoom, setZoom } from '@studio/shared/lib/ui-zoom'

export function useUiZoom() {
	const [zoom, setZoomState] = useState(getZoom)

	useEffect(() => {
		function sync() {
			setZoomState(getZoom())
		}
		window.addEventListener(ZOOM_CHANGE_EVENT, sync)
		return () => window.removeEventListener(ZOOM_CHANGE_EVENT, sync)
	}, [])

	const update = useCallback((factor: number) => {
		void setZoom(factor).then(setZoomState)
	}, [])

	return { zoom, setZoom: update }
}
