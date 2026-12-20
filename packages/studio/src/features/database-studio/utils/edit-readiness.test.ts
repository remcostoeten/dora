import { describe, expect, it } from 'vitest'
import type { ColumnDefinition } from '../types'
import { getTableEditReadiness, resolveStatusBarEditState } from './edit-readiness'

const SINGLE_PK: ColumnDefinition[] = [
	{ name: 'id', type: 'integer', nullable: false, primaryKey: true },
	{ name: 'name', type: 'text', nullable: false, primaryKey: false }
]

const NO_PK: ColumnDefinition[] = [
	{ name: 'name', type: 'text', nullable: false, primaryKey: false },
	{ name: 'email', type: 'text', nullable: true, primaryKey: false }
]

const COMPOSITE_PK: ColumnDefinition[] = [
	{ name: 'org_id', type: 'integer', nullable: false, primaryKey: true },
	{ name: 'user_id', type: 'integer', nullable: false, primaryKey: true },
	{ name: 'role', type: 'text', nullable: false, primaryKey: false }
]

describe('getTableEditReadiness', () => {
	it('allows editing when source is writable, unmasked, and has a single primary key', () => {
		expect(
			getTableEditReadiness({
				columns: SINGLE_PK,
				canEditRows: true,
				masked: false
			})
		).toEqual({ editable: true, code: null, reason: null })
	})

	it('reports missing primary key before editing', () => {
		const readiness = getTableEditReadiness({
			columns: NO_PK,
			canEditRows: true,
			masked: false
		})
		expect(readiness.editable).toBe(false)
		expect(readiness.code).toBe('no-primary-key')
		expect(readiness.reason).toContain('no primary key')
	})

	it('reports composite primary key before editing', () => {
		const readiness = getTableEditReadiness({
			columns: COMPOSITE_PK,
			canEditRows: true,
			masked: false
		})
		expect(readiness.editable).toBe(false)
		expect(readiness.code).toBe('composite-primary-key')
		expect(readiness.reason).toContain('composite primary key')
	})

	it('reports privacy mode before primary key checks', () => {
		const readiness = getTableEditReadiness({
			columns: NO_PK,
			canEditRows: true,
			masked: true
		})
		expect(readiness.editable).toBe(false)
		expect(readiness.code).toBe('privacy-masked')
	})

	it('distinguishes file sessions from general read-only sources', () => {
		const fileSession = getTableEditReadiness({
			columns: SINGLE_PK,
			canEditRows: false,
			masked: false,
			isDataFileSession: true
		})
		expect(fileSession.code).toBe('readonly-source')
		expect(fileSession.reason).toContain('file sessions')

		const generic = getTableEditReadiness({
			columns: SINGLE_PK,
			canEditRows: false,
			masked: false,
			isDataFileSession: false
		})
		expect(generic.code).toBe('readonly-source')
		expect(generic.reason).toContain('does not allow row edits')
	})
})

describe('resolveStatusBarEditState', () => {
	it('prioritizes saving over staged and prior feedback', () => {
		expect(
			resolveStatusBarEditState({
				saveFeedback: { state: 'failed', message: 'boom' },
				isSaving: true,
				stagedCount: 3
			})
		).toEqual({ state: 'saving', count: undefined })
	})

	it('surfaces failed state alongside remaining staged count', () => {
		expect(
			resolveStatusBarEditState({
				saveFeedback: { state: 'failed', message: 'constraint failed' },
				isSaving: false,
				stagedCount: 2
			})
		).toEqual({ state: 'failed', message: 'constraint failed', stagedCount: 2 })
	})

	it('surfaces staged edits when idle or previously saved', () => {
		expect(
			resolveStatusBarEditState({
				saveFeedback: { state: 'saved', count: 1 },
				isSaving: false,
				stagedCount: 4
			})
		).toEqual({ state: 'staged', count: 4 })
	})

	it('surfaces saved state when no staged edits remain', () => {
		expect(
			resolveStatusBarEditState({
				saveFeedback: { state: 'saved', count: 2 },
				isSaving: false,
				stagedCount: 0
			})
		).toEqual({ state: 'saved', count: 2 })
	})
})
