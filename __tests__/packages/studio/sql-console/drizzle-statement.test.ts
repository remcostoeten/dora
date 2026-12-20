import { describe, expect, it } from 'vitest'
import { findDrizzleStatementAtLine } from '@studio/features/drizzle-runner/utils/drizzle-statement'

function at(source: string, line: number) {
	const lookup = findDrizzleStatementAtLine(source, line)
	return lookup.status === 'found' ? lookup.text : lookup.status
}

describe('findDrizzleStatementAtLine', () => {
	it('returns the whole chain from any of its lines', () => {
		const chain =
			'db.update(users)\n  .set({\n    name: "a;b"\n  })\n  // only one\n  .where(eq(users.id, 5))'
		const source = `db.select().from(users)\n${chain}\ndb.select().from(orders)`
		expect(at(source, 1)).toBe('db.select().from(users)')
		for (const line of [2, 3, 4, 7]) expect(at(source, line)).toBe(chain)
		expect(at(source, 8)).toBe('db.select().from(orders)')
	})

	it('keeps template literals and their interpolations whole', () => {
		const source =
			'db.execute(sql`DELETE FROM users\nWHERE id = ${pick({ a: `1` })};`)\ndb.select().from(a)'
		expect(at(source, 1)).toMatch(/^db\.execute\([\s\S]*;`\)$/)
		expect(at(source, 3)).toBe('db.select().from(a)')
	})

	it('joins a line that ends on an unfinished expression', () => {
		expect(at('await\ndb.delete(users).\nwhere(eq(users.id, 1));', 2)).toBe(
			'await\ndb.delete(users).\nwhere(eq(users.id, 1));'
		)
	})

	it('refuses unfinished or shared code', () => {
		expect(at('db.delete(users)\n  .where(eq(users.id, 5)', 1)).toBe('unclear')
		expect(at('db.execute(sql`DELETE FROM a\nWHERE', 1)).toBe('unclear')
		expect(at('db.delete(a); db.delete(b)', 1)).toBe('several')
		expect(at('// nothing', 1)).toBe('none')
	})
})
