import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import type { NewConnection, ProviderFlowProps } from './types'

type Options = ProviderFlowProps & {
	target: string | null
	onError: (message: string | null) => void
}

export function useConnectionBuild({ target, onComplete, onError }: Options) {
	const [isBuilding, setIsBuilding] = useState(false)
	const requestIdRef = useRef(0)

	const cancelBuild = useCallback(() => {
		requestIdRef.current += 1
		setIsBuilding(false)
	}, [])

	useLayoutEffect(() => cancelBuild, [cancelBuild, target])

	async function build(mint: () => Promise<NewConnection>, onMinted?: () => void) {
		if (isBuilding) return
		const requestId = ++requestIdRef.current
		setIsBuilding(true)
		onError(null)
		try {
			const connection = await mint()
			if (requestId !== requestIdRef.current) return
			onMinted?.()
			await onComplete(connection)
		} catch (caught) {
			if (requestId === requestIdRef.current) onError(formatBackendError(caught))
		} finally {
			if (requestId === requestIdRef.current) setIsBuilding(false)
		}
	}

	return { isBuilding, build, cancelBuild }
}
