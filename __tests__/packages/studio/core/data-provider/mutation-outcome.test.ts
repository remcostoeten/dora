import { describe, expect, it } from 'vitest'
import { requireMutationOutcome } from '@studio/core/data-provider/hooks'

describe('mutation outcomes', () => {
	it('accepts a delete that found fewer rows, because the others were already gone', () => {
		const outcome = { success: true, affected_rows: 1, message: null }
		expect(requireMutationOutcome({ ok: true, data: outcome }, 'delete', 2)).toBe(outcome)
		expect(() =>
			requireMutationOutcome(
				{ ok: true, data: { ...outcome, success: false, message: 'rejected' } },
				'delete',
				2
			)
		).toThrow('rejected')
	})

	for (const [operation, count] of [
		['update', 1],
		['update', 2],
		['insert', 1],
		['insert', 2],
		['duplicate', 2]
	] as const) {
		it('requires exactly ' + count + ' matches for ' + operation, () => {
			const outcome = { success: true, affected_rows: count, message: null }
			expect(requireMutationOutcome({ ok: true, data: outcome }, operation, count)).toBe(
				outcome
			)
			for (const affected_rows of [0, count - 1, count + 1]) {
				expect(() =>
					requireMutationOutcome(
						{ ok: true, data: { ...outcome, affected_rows } },
						operation,
						count
					)
				).toThrow()
			}
			expect(() =>
				requireMutationOutcome(
					{ ok: true, data: { ...outcome, success: false, message: 'rejected' } },
					operation,
					count
				)
			).toThrow('rejected')
			expect(() =>
				requireMutationOutcome({ ok: false, error: 'offline' }, operation, count)
			).toThrow('offline')
		})
	}
})
