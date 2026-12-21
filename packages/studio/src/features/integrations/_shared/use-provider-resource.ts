import { useCallback, useEffect, useRef, useState } from 'react'
import { formatBackendError } from '@studio/shared/utils/backend-error'

type Load<Value> = () => Promise<Value>

export function useProviderResource<Value>(load: Load<Value> | null, empty: Value) {
	const [startedLoad, setStartedLoad] = useState<Load<Value> | null>(null)
	const [value, setValue] = useState(empty)
	const [isLoading, setIsLoading] = useState(false)
	const [hasLoaded, setHasLoaded] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const requestIdRef = useRef(0)

	const refresh = useCallback(async () => {
		if (!load) return
		const requestId = ++requestIdRef.current
		setIsLoading(true)
		setError(null)
		try {
			const resolved = await load()
			if (requestId !== requestIdRef.current) return
			setValue(resolved)
			setHasLoaded(true)
		} catch (caught) {
			if (requestId !== requestIdRef.current) return
			setValue(empty)
			setHasLoaded(false)
			setError(formatBackendError(caught))
		} finally {
			if (requestId === requestIdRef.current) setIsLoading(false)
		}
	}, [load, empty])

	useEffect(() => {
		setStartedLoad(() => load)
		setValue(empty)
		setHasLoaded(false)
		setError(null)
		setIsLoading(false)
		void refresh()
		return () => {
			requestIdRef.current += 1
		}
	}, [load, empty, refresh])

	const isCurrent = startedLoad === load
	return {
		value: isCurrent ? value : empty,
		isLoading: isCurrent ? isLoading : load !== null,
		hasLoaded: isCurrent && hasLoaded,
		error: isCurrent ? error : null,
		refresh
	}
}
