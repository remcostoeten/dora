import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatBackendError } from '@studio/shared/utils/backend-error'

type AuthMethod = 'token' | 'browser'

type AuthSession = {
	attempted: boolean
	pending: Set<AuthMethod>
}

type AuthOptions = {
	checkConnected: () => Promise<boolean>
	saveToken: (token: string) => Promise<boolean | void>
	removeCredentials: () => Promise<void>
}

const NOTHING_PENDING: ReadonlySet<AuthMethod> = new Set()

function createSession(): AuthSession {
	return { attempted: false, pending: new Set() }
}

export function useProviderAuth({ checkConnected, saveToken, removeCredentials }: AuthOptions) {
	const [isConnected, setIsConnected] = useState(false)
	const [token, setToken] = useState('')
	const [pending, setPending] = useState(NOTHING_PENDING)
	const [error, setError] = useState<string | null>(null)
	const sessionRef = useRef(createSession())

	const startSession = useCallback(() => {
		sessionRef.current = createSession()
		setPending(NOTHING_PENDING)
	}, [])

	useEffect(() => {
		const session = sessionRef.current
		function apply(connected: boolean) {
			if (sessionRef.current === session && !session.attempted) setIsConnected(connected)
		}
		void checkConnected().then(apply, () => apply(false))
	}, [checkConnected])

	useLayoutEffect(() => startSession, [startSession])

	async function authorize(
		method: AuthMethod,
		request: () => Promise<boolean | void>
	): Promise<boolean> {
		const session = sessionRef.current
		if (session.pending.has(method)) return false
		session.attempted = true
		session.pending.add(method)
		setPending(new Set(session.pending))
		setError(null)
		try {
			const accepted = await request()
			if (sessionRef.current !== session || accepted === false) return false
			startSession()
			setToken('')
			setIsConnected(true)
			return true
		} catch (caught) {
			if (sessionRef.current === session) setError(formatBackendError(caught))
			return false
		} finally {
			if (sessionRef.current === session) {
				session.pending.delete(method)
				setPending(new Set(session.pending))
			}
		}
	}

	async function submitToken() {
		const trimmed = token.trim()
		if (trimmed) await authorize('token', () => saveToken(trimmed))
	}

	async function disconnect(): Promise<boolean> {
		startSession()
		try {
			await removeCredentials()
			setIsConnected(false)
			setToken('')
			setError(null)
			return true
		} catch (caught) {
			setError(formatBackendError(caught))
			return false
		}
	}

	return {
		isConnected,
		token,
		setToken,
		error,
		setError,
		isSubmittingToken: pending.has('token'),
		isAuthorizingInBrowser: pending.has('browser'),
		authorizeInBrowser: (request: () => Promise<void>) => authorize('browser', request),
		submitToken,
		disconnect
	}
}
