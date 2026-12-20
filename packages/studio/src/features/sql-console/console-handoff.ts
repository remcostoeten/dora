type Handoff = {
	'dora-open-table-in-sql': { tableName: string }
	'dora-open-sql-content': { sql: string }
}

type Pending = { [Name in keyof Handoff]?: Handoff[Name] }

const pending: Pending = {}

/**
 * @name sendToSqlConsole
 * @description Hands a table or a statement to the SQL console. When the console
 * has not mounted yet, the request waits until it does.
 *
 * @example
 * sendToSqlConsole('dora-open-table-in-sql', { tableName: 'public.orders' })
 */
export function sendToSqlConsole<Name extends keyof Handoff>(
	name: Name,
	detail: Handoff[Name]
): void {
	const isUnhandled = window.dispatchEvent(new CustomEvent(name, { detail, cancelable: true }))
	if (isUnhandled) pending[name] = detail as Pending[Name]
}

/**
 * @name receiveInSqlConsole
 * @description Runs the handler for a request that was waiting and for every
 * later one. Returns a cleanup that stops listening.
 *
 * @example
 * useEffect(() => receiveInSqlConsole('dora-open-sql-content', ({ sql }) => load(sql)), [])
 */
export function receiveInSqlConsole<Name extends keyof Handoff>(
	name: Name,
	handler: (detail: Handoff[Name]) => void
): () => void {
	function onRequest(event: Event) {
		event.preventDefault()
		handler((event as CustomEvent<Handoff[Name]>).detail)
	}

	const waiting = pending[name]
	if (waiting) {
		delete pending[name]
		handler(waiting as Handoff[Name])
	}
	window.addEventListener(name, onRequest)
	return () => window.removeEventListener(name, onRequest)
}
