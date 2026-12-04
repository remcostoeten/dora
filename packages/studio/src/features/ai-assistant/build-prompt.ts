import type { AiMessage } from '@studio/lib/bindings'
import type { AiAssistantContext, ChatMessage } from './types'

const MAX_EDITOR_CONTEXT_CHARS = 6000

function formatViewName(view: string | undefined): string | null {
	if (!view) return null
	return view
		.split('-')
		.map(function (part) {
			return part.charAt(0).toUpperCase() + part.slice(1)
		})
		.join(' ')
}

function formatEditorMode(mode: 'sql' | 'drizzle'): string {
	return mode === 'sql' ? 'SQL' : 'Drizzle'
}

function truncateEditorContent(content: string): string {
	if (content.length <= MAX_EDITOR_CONTEXT_CHARS) return content
	return content.slice(content.length - MAX_EDITOR_CONTEXT_CHARS)
}

function buildContextBlock(context: AiAssistantContext | undefined): string {
	if (!context) return ''

	const lines: string[] = ['Current Dora UI context:']
	const viewName = formatViewName(context.activeView)
	if (viewName) lines.push(`- Active view: ${viewName}`)
	if (context.activeConnectionId)
		lines.push(`- Active connection id: ${context.activeConnectionId}`)
	if (context.selectedTableId) lines.push(`- Selected table id: ${context.selectedTableId}`)
	if (context.selectedTableName) lines.push(`- Selected table name: ${context.selectedTableName}`)

	if (context.selectedTableColumns && context.selectedTableColumns.length > 0) {
		lines.push('- Selected table columns:')
		for (const column of context.selectedTableColumns.slice(0, 40)) {
			const annotations = [
				column.primaryKey ? 'primary key' : '',
				column.nullable === false ? 'not null' : '',
				column.foreignKey ? `fk ${column.foreignKey}` : ''
			].filter(Boolean)
			lines.push(
				`  - ${column.name} ${column.dataType}${annotations.length > 0 ? ` (${annotations.join(', ')})` : ''}`
			)
		}
	}

	if (context.editor?.content.trim()) {
		const truncated = context.editor.content.length > MAX_EDITOR_CONTEXT_CHARS
		lines.push(
			`- Active editor mode: ${formatEditorMode(context.editor.mode)}${truncated ? ' (tail excerpt)' : ''}`
		)
		lines.push('- Active editor draft:')
		lines.push('```' + context.editor.mode)
		lines.push(truncateEditorContent(context.editor.content).trim())
		lines.push('```')
	}

	lines.push('SQL syntax notes:')
	lines.push('- Use the active database dialect for quoting, casts, and functions.')
	lines.push(
		'- Common query shape: SELECT ... FROM ... WHERE ... GROUP BY ... HAVING ... ORDER BY ... LIMIT ... OFFSET ....'
	)
	lines.push(
		'- Use JOIN ... ON ... for related tables, CTEs with WITH for multi-step queries, and subqueries when they improve clarity.'
	)
	lines.push(
		'- Use INSERT INTO ... VALUES ..., UPDATE ... SET ... WHERE ..., and DELETE FROM ... WHERE ... for data changes.'
	)

	if (lines.length === 1) return ''
	return lines.join('\n')
}

/**
 * @name buildChatMessages
 * @description Turns the chat history into the messages array sent to the AI provider. The UI context block becomes a system message and every non-empty chat message stays its own user or assistant turn.
 * @example buildChatMessages([{ id: '1', role: 'user', content: 'Count users', createdAt: 0 }], { activeView: 'sql-console' })
 */
export function buildChatMessages(
	messages: ChatMessage[],
	context?: AiAssistantContext
): AiMessage[] {
	const turns: AiMessage[] = messages
		.filter(function (m) {
			return m.content.trim().length > 0
		})
		.map(function (m) {
			return { role: m.role, content: m.content.trim() }
		})

	if (turns.length === 0) return []
	const contextBlock = buildContextBlock(context)
	return contextBlock ? [{ role: 'system', content: contextBlock }, ...turns] : turns
}
