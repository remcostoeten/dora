import { useCallback, useEffect, useRef, useState } from 'react'
import type { NeonBranch } from '@studio/lib/bindings'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { listNeonBranches } from './neon-api'

// Fetches the branches of a single Neon project, re-fetching whenever the
// selected project changes or Retry is triggered. Passing `null` clears the
// list without hitting the API.
export function useNeonBranches(projectId: string | null) {
	const [branches, setBranches] = useState<NeonBranch[]>([])
	const [isLoading, setIsLoading] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const requestIdRef = useRef(0)

	const refresh = useCallback(
		async function refresh() {
			if (!projectId) return
			const requestId = ++requestIdRef.current
			setIsLoading(true)
			setError(null)
			try {
				const resolved = await listNeonBranches(projectId)
				if (requestId !== requestIdRef.current) return
				setBranches(resolved)
			} catch (caught) {
				if (requestId !== requestIdRef.current) return
				setBranches([])
				setError(formatBackendError(caught))
			} finally {
				if (requestId === requestIdRef.current) {
					setIsLoading(false)
				}
			}
		},
		[projectId]
	)

	useEffect(
		function loadBranches() {
			if (!projectId) {
				requestIdRef.current += 1
				setBranches([])
				setError(null)
				setIsLoading(false)
				return
			}
			setBranches([])
			void refresh()
			return function () {
				requestIdRef.current += 1
			}
		},
		[projectId, refresh]
	)

	return { branches, isLoading, error, refresh }
}
