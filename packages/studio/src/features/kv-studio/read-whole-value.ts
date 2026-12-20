import type { KvValue } from '@studio/lib/bindings'

const MAX_PAGE_SIZE = 1_000
const CHANGED_ERROR = 'This key changed while it was loading. Open it again.'

type KvStringValue = Extract<KvValue, { type: 'string' }>
type WireBytes = KvStringValue['value']
type Position = { cursor: number | null; offset: number }
type ReadPage = (position: Position, limit: number) => Promise<KvValue>

function toBytes(value: WireBytes): Uint8Array {
	if (value.encoding === 'utf_8') return new TextEncoder().encode(value.value)
	return Uint8Array.from(atob(value.value), (character) => character.charCodeAt(0))
}

function fromBytes(bytes: Uint8Array): WireBytes {
	try {
		const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
		return { encoding: 'utf_8', value }
	} catch {
		let binary = ''
		for (const byte of bytes) binary += String.fromCharCode(byte)
		return { encoding: 'base_64', value: btoa(binary) }
	}
}

async function readWholeString(
	first: KvStringValue,
	readPage: ReadPage,
	limit: number
): Promise<KvStringValue> {
	const chunks = [toBytes(first.value)]
	let length = chunks[0].length
	let isTruncated = first.truncated

	while (isTruncated && length < limit) {
		const page = await readPage(
			{ cursor: null, offset: length },
			Math.min(limit - length, MAX_PAGE_SIZE)
		)
		if (page.type !== 'string' || page.total_bytes !== first.total_bytes) {
			throw new Error(CHANGED_ERROR)
		}
		const chunk = toBytes(page.value)
		if (chunk.length === 0) throw new Error(CHANGED_ERROR)
		chunks.push(chunk)
		length += chunk.length
		isTruncated = page.truncated
	}
	if (chunks.length === 1) return first

	const bytes = new Uint8Array(length)
	let position = 0
	for (const chunk of chunks) {
		bytes.set(chunk, position)
		position += chunk.length
	}
	return { ...first, value: fromBytes(bytes), truncated: isTruncated }
}

function uniqueBy<T>(items: T[], getKey: (item: T) => WireBytes): T[] {
	const byKey = new Map<string, T>()
	for (const item of items) {
		const key = getKey(item)
		byKey.set(`${key.encoding}:${key.value}`, item)
	}
	return Array.from(byKey.values())
}

function appendPage(current: KvValue, page: KvValue): KvValue {
	if (current.type === 'list' && page.type === 'list') {
		return { ...page, offset: current.offset, items: [...current.items, ...page.items] }
	}
	if (current.type === 'hash' && page.type === 'hash') {
		const entries = [...current.entries, ...page.entries]
		return { ...page, entries: uniqueBy(entries, (entry) => entry.field) }
	}
	if (current.type === 'set' && page.type === 'set') {
		const members = [...current.members, ...page.members]
		return { ...page, members: uniqueBy(members, (member) => member) }
	}
	if (current.type === 'sorted_set' && page.type === 'sorted_set') {
		const members = [...current.members, ...page.members]
		return { ...page, members: uniqueBy(members, (member) => member.member) }
	}
	throw new Error(CHANGED_ERROR)
}

function getNextPosition(value: Exclude<KvValue, KvStringValue>): Position | null {
	if (value.type === 'list') {
		const isComplete = !value.has_more || value.items.length >= value.total_items
		return isComplete ? null : { cursor: null, offset: value.items.length }
	}
	return value.cursor === 0 ? null : { cursor: value.cursor, offset: 0 }
}

function countItems(value: Exclude<KvValue, KvStringValue>): number {
	if (value.type === 'list') return value.items.length
	return value.type === 'hash' ? value.entries.length : value.members.length
}

/**
 * @name readWholeValue
 * @description Reads a key page by page until the limit is reached or nothing
 * is left, because the backend returns at most 1,000 bytes or items per read.
 *
 * @example
 * const value = await readWholeValue(readPage, Number.POSITIVE_INFINITY)
 */
export async function readWholeValue(readPage: ReadPage, limit: number): Promise<KvValue> {
	let value = await readPage({ cursor: null, offset: 0 }, Math.min(limit, MAX_PAGE_SIZE))
	if (value.type === 'string') return readWholeString(value, readPage, limit)

	while (value.type !== 'string' && countItems(value) < limit) {
		const position = getNextPosition(value)
		if (!position) break
		const page = await readPage(position, Math.min(limit - countItems(value), MAX_PAGE_SIZE))
		if (page.type === 'list' && page.items.length === 0) throw new Error(CHANGED_ERROR)
		value = appendPage(value, page)
	}
	return value
}
