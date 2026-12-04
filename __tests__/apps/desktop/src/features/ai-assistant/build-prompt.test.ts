import { describe, expect, it } from 'vitest'
import { buildChatMessages } from '@/features/ai-assistant/build-prompt'

describe('buildChatMessages', function () {
	it('sends the Dora UI context as a system message before the chat turns', function () {
		const messages = buildChatMessages(
			[
				{
					id: 'user-1',
					role: 'user',
					content: 'How do I search this table?',
					createdAt: 1
				}
			],
			{
				activeView: 'database-studio',
				activeConnectionId: 'conn-1',
				selectedTableId: 'public.messages',
				selectedTableName: 'messages',
				selectedTableColumns: [
					{ name: 'id', dataType: 'uuid', primaryKey: true, nullable: false },
					{ name: 'message', dataType: 'text', nullable: true }
				],
				editor: {
					mode: 'sql',
					content: "SELECT * FROM messages WHERE message ILIKE '%quinten%';"
				}
			}
		)

		expect(messages).toHaveLength(2)
		expect(messages[0].role).toBe('system')
		const context = messages[0].content
		expect(context).toContain('Current Dora UI context:')
		expect(context).toContain('- Active view: Database Studio')
		expect(context).toContain('- Selected table id: public.messages')
		expect(context).toContain('- message text')
		expect(context).toContain('- Active editor mode: SQL')
		expect(context).toContain("SELECT * FROM messages WHERE message ILIKE '%quinten%';")
		expect(context).toContain('SQL syntax notes:')
		expect(context).toContain(
			'SELECT ... FROM ... WHERE ... GROUP BY ... HAVING ... ORDER BY ... LIMIT ... OFFSET ...'
		)
		expect(messages[1]).toEqual({ role: 'user', content: 'How do I search this table?' })
	})

	it('keeps each chat turn as its own message without a transcript', function () {
		const messages = buildChatMessages([
			{ id: 'u1', role: 'user', content: 'Count users', createdAt: 1 },
			{ id: 'a1', role: 'assistant', content: 'SELECT COUNT(*) FROM users', createdAt: 2 },
			{ id: 'a2', role: 'assistant', content: '   ', createdAt: 3 },
			{ id: 'u2', role: 'user', content: 'Only active ones', createdAt: 4 }
		])

		expect(messages).toEqual([
			{ role: 'user', content: 'Count users' },
			{ role: 'assistant', content: 'SELECT COUNT(*) FROM users' },
			{ role: 'user', content: 'Only active ones' }
		])
	})
})
