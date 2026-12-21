import { useCallback, useEffect, useRef, useState } from 'react'
import type { NeonProjectList } from '@studio/lib/bindings'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { listNeonProjects } from './neon-api'

const EMPTY: NeonProjectList = { projects: [], unavailableProjectIds: [] }

export function useNeonProjects(enabled: boolean, orgId: string | null) {
	const [list, setList] = useState(EMPTY)
	const [isLoading, setIsLoading] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const requestIdRef = useRef(0)

	const refresh = useCallback(
		async function refresh() {
			if (!enabled) return
			const requestId = ++requestIdRef.current
			setIsLoading(true)
			setError(null)
			try {
				const resolved = await listNeonProjects(orgId)
				if (requestId !== requestIdRef.current) return
				setList(resolved)
			} catch (caught) {
				if (requestId !== requestIdRef.current) return
				setList(EMPTY)
				setError(formatBackendError(caught))
			} finally {
				if (requestId === requestIdRef.current) {
					setIsLoading(false)
				}
			}
		},
		[enabled, orgId]
	)

	useEffect(
		function loadProjects() {
			if (!enabled) {
				requestIdRef.current += 1
				setList(EMPTY)
				setError(null)
				setIsLoading(false)
				return
			}
			setList(EMPTY)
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
		setError(null)
		setIsLoading(false)
	}, [])

	return { ...list, isLoading, error, refresh, reset }
}
