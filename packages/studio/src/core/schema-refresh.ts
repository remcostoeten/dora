import { clearTableSnapshots } from './workspace-store'

export const ROW_COUNTS_CHANGED_EVENT = 'dora-row-counts-changed'

const DATA_WRITE = /\b(insert|update|delete|merge|replace|truncate|copy)\b/i
const SCHEMA_OR_COUNT_CHANGE =
	/\b(create|alter|drop|truncate|rename|attach|detach|insert|delete|merge|replace)\b|\bselect\b[^;]*\binto\b/i
// Line comments, block comments and single-quoted strings.
const COMMENTS_AND_STRINGS = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g

/**
 * @name shouldRefreshSchemaAfterQuery
 * @description Guesses from the SQL text whether tables or row counts can differ after it ran. Only for SQL that the desktop backend did not run itself, because the backend reports its own changes.
 * @example
 * shouldRefreshSchemaAfterQuery('SELECT * INTO copy FROM users') // true
 */
export function shouldRefreshSchemaAfterQuery(sql: string): boolean {
	return SCHEMA_OR_COUNT_CHANGE.test(withoutCommentsAndStrings(sql))
}

function withoutCommentsAndStrings(sql: string): string {
	return sql.replace(COMMENTS_AND_STRINGS, ' ')
}

export function dispatchSchemaRefresh(connectionId: string): void {
	window.dispatchEvent(new CustomEvent('dora-schema-refresh', { detail: { connectionId } }))
}

export function dispatchRowCountsChanged(connectionId: string): void {
	window.dispatchEvent(new CustomEvent(ROW_COUNTS_CHANGED_EVENT, { detail: { connectionId } }))
}

export function notifySchemaChanged(connectionId: string, sql: string): void {
	if (typeof window === 'undefined' || !connectionId) return
	const refreshesSchema = shouldRefreshSchemaAfterQuery(sql)
	if (!refreshesSchema && !DATA_WRITE.test(withoutCommentsAndStrings(sql))) return

	clearTableSnapshots()
	if (refreshesSchema) dispatchSchemaRefresh(connectionId)
}
