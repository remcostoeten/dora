import { useCallback, useEffect, useRef, useState } from 'react'
import type { NeonOrganizationList } from '@studio/lib/bindings'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { listNeonOrganizations } from './neon-api'

const EMPTY: NeonOrganizationList = { organizations: [], requiresOrgId: true }

export function useNeonOrganizations(enabled: boolean) {
	const [list, setList] = useState(EMPTY)
	const [isLoading, setIsLoading] = useState(false)
	const [hasLoaded, setHasLoaded] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const requestIdRef = useRef(0)

	const refresh = useCallback(
		async function refresh() {
			if (!enabled) return
			const requestId = ++requestIdRef.current
			setIsLoading(true)
			setError(null)
			try {
				const resolved = await listNeonOrganizations()
				if (requestId !== requestIdRef.current) return
				setList(resolved)
				setHasLoaded(true)
			} catch (caught) {
				if (requestId !== requestIdRef.current) return
				setList(EMPTY)
				setHasLoaded(false)
				setError(formatBackendError(caught))
			} finally {
				if (requestId === requestIdRef.current) {
					setIsLoading(false)
				}
			}
		},
		[enabled]
	)

	useEffect(
		function loadOrganizations() {
			if (!enabled) {
				requestIdRef.current += 1
				setList(EMPTY)
				setHasLoaded(false)
				setError(null)
				setIsLoading(false)
				return
			}
			void refresh()
			return function () {
				requestIdRef.current += 1
			}
		},
		[enabled, refresh]
	)

	const reset = useCallback(function reset() {
		requestIdRef.current += 1
		setList(EMPTY)
		setHasLoaded(false)
		setError(null)
		setIsLoading(false)
	}, [])

	return { ...list, isLoading, hasLoaded, error, refresh, reset }
}
