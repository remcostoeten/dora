import { describe, expect, it } from 'vitest'
import { createNeonConnectionId } from '@studio/core/data-provider/adapters/neon/connections'
import { noticeModeOf } from './notice-mode'
import { parseFolded } from './notice-store'

describe('connection notice', () => {
	it('only calls a connection live or safe when it is', () => {
		expect(noticeModeOf(createNeonConnectionId())).toBe('live')
		expect(noticeModeOf('demo-ecommerce-001')).toBe('demo')
		expect(noticeModeOf('demo-blog-002')).toBe('sample')
		expect(noticeModeOf(crypto.randomUUID())).toBe('sample')
	})

	it('keeps folding per kind of database', () => {
		expect(parseFolded(null)).toEqual([])
		expect(parseFolded('demo')).toEqual(['demo'])
		expect(parseFolded('true')).toEqual(['live', 'demo', 'sample'])
	})
})
