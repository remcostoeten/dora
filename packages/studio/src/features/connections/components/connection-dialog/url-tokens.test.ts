import { describe, expect, it } from 'vitest'
import { tokenizeUrl } from './url-tokens'

describe('tokenizeUrl', () => {
	it('names every part of a full URL', () => {
		const parts = tokenizeUrl('postgres://app:p@ss@db.io:5432/shop?sslmode=require&x=1')
			.filter((token) => token.kind !== 'punctuation')
			.map((token) => [token.kind, token.text])
		expect(parts).toEqual([
			['scheme', 'postgres'],
			['user', 'app'],
			['password', 'p@ss'],
			['host', 'db.io'],
			['port', '5432'],
			['database', 'shop'],
			['param', 'sslmode'],
			['value', 'require'],
			['param', 'x'],
			['value', '1']
		])
	})

	it.each([
		'',
		'post',
		'postgres:/',
		'postgres://',
		'postgres://app:',
		'postgres://app:pw@',
		'postgres://u:p@[::1]:5432/a/b?x&y=&=z#end',
		'libsql://shop.turso.io?authToken=a=b',
		'  mysql://db\n/shop\n',
		'not a url'
	])('keeps the text of %j intact', (raw) => {
		expect(
			tokenizeUrl(raw)
				.map((token) => token.text)
				.join('')
		).toBe(raw)
	})
})
