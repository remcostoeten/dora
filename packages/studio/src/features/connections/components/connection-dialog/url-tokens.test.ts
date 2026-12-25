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
		['postgres://app:p/a@db.io/shop', 'p/a', 'db.io'],
		['postgres://app:p?a#b@db.io/shop', 'p?a#b', 'db.io'],
		['postgres://app:pw@db.io/shop?email=a@b.io', 'pw', 'db.io'],
		['postgres://db.io:5432/shop?email=a@b.io', undefined, 'db.io']
	])('finds the password and host in %j', (raw, password, host) => {
		const tokens = tokenizeUrl(raw)
		expect(tokens.find((token) => token.kind === 'password')?.text).toBe(password)
		expect(tokens.find((token) => token.kind === 'host')?.text).toBe(host)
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
