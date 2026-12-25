export type UrlTokenKind =
	| 'scheme'
	| 'user'
	| 'password'
	| 'host'
	| 'port'
	| 'database'
	| 'param'
	| 'value'
	| 'punctuation'
	| 'plain'

export type UrlToken = { kind: UrlTokenKind; text: string }

// Splits scheme, credentials, host, port, path, query and fragment; every part after the scheme may be missing. A password may hold / ? # when no @ comes before them, as in detect.ts.
const URL_PARTS =
	/^(\s*[a-z][a-z0-9+.-]*)(:\/\/)(?:([^:@/?#]*)(?:(:)([^/?#]*(?=@)|(?:[^?&]|[?&](?![\w-]+=))*(?=@[^@]*$)))?(@))?(\[[^\]]*\]?|[^:/?#]*)(?:(:)([^/?#]*))?(?:(\/)([^?#]*))?(?:(\?)([^#]*))?(#.*)?$/is

/**
 * @name tokenizeUrl
 * @description Splits a connection URL into coloured parts for the URL field.
 * Works on half-typed URLs, and the token texts always join back to the input.
 *
 * @example
 * tokenizeUrl('postgres://app@db/shop')[0] // { kind: 'scheme', text: 'postgres' }
 */
export function tokenizeUrl(raw: string): UrlToken[] {
	const parts = raw.match(URL_PARTS)
	if (!parts) return raw ? [{ kind: 'plain', text: raw }] : []

	const tokens: UrlToken[] = []
	function push(kind: UrlTokenKind, text: string | undefined) {
		if (text) tokens.push({ kind, text })
	}

	push('scheme', parts[1])
	push('punctuation', parts[2])
	push('user', parts[3])
	push('punctuation', parts[4])
	push('password', parts[5])
	push('punctuation', parts[6])
	push('host', parts[7])
	push('punctuation', parts[8])
	push('port', parts[9])
	push('punctuation', parts[10])
	push('database', parts[11])
	push('punctuation', parts[12])
	for (const piece of (parts[13] ?? '').split(/(&)/)) {
		if (piece === '&') {
			push('punctuation', piece)
			continue
		}
		const equals = piece.indexOf('=')
		push('param', equals < 0 ? piece : piece.slice(0, equals))
		if (equals < 0) continue
		push('punctuation', '=')
		push('value', piece.slice(equals + 1))
	}
	push('plain', parts[14])
	return tokens
}
