import type { Connection } from '../../types'
import { DATABASE_META } from '../database-icons'
import type { Detection } from './detect'

/**
 * @name pasteProblem
 * @description Explains why pasted text could not fill in the connection.
 *
 * @example
 * pasteProblem('hello', null, null)
 * // "There is no database URL in what you pasted."
 */
export function pasteProblem(
	text: string,
	found: Detection | null,
	original: Connection | null
): string {
	if (!text.trim()) return 'There is no text on the clipboard.'
	if (found?.kind === 'unknown') return `Dora can't read ${found.scheme}:// URLs.`
	if (original && (found?.kind === 'url' || found?.kind === 'file')) {
		const pasted = DATABASE_META[found.engine].name
		const saved = DATABASE_META[original.type].name
		return `That is a ${pasted} connection, but this one is ${saved}. Add it as a new connection.`
	}
	return 'There is no database URL in what you pasted.'
}
