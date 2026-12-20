import { commands } from '@studio/lib/bindings'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { readWholeValue } from './read-whole-value'
import type { KvAdapter, KvCommandResult, KvValueType } from './types'

type CommandResult<T> = { status: 'ok'; data: T } | { status: 'error'; error: unknown }

function unwrap<T>(result: CommandResult<T>): T {
	if (result.status === 'ok') return result.data
	throw new Error(formatBackendError(result.error))
}

type WireBytes = { encoding: 'utf_8' | 'base_64'; value: string }

const PARTIAL_VALUE_ERROR = 'Only part of this value could be loaded, so it was not saved.'
const BASE64_PREFIX = '[base64] '

function text(value: WireBytes): string {
	return value.encoding === 'utf_8' ? value.value : `${BASE64_PREFIX}${value.value}`
}

function renderRawResult(value: unknown): unknown {
	if (!value || typeof value !== 'object') return value
	const result = value as { type?: string; value?: unknown }
	if (result.type === 'null') return null
	if (result.type === 'bytes' && result.value && typeof result.value === 'object') {
		return text(result.value as WireBytes)
	}
	if (result.type === 'array' || result.type === 'set') {
		return Array.isArray(result.value) ? result.value.map(renderRawResult) : []
	}
	if (result.type === 'map') {
		return Array.isArray(result.value)
			? result.value.map(function (entry) {
					return Array.isArray(entry) ? entry.map(renderRawResult) : entry
				})
			: []
	}
	return result.value
}

function toValueType(value: string): KvValueType | null {
	if (value === 'sorted_set') return 'zset'
	if (value === 'string' || value === 'hash' || value === 'list' || value === 'set') return value
	return null
}

export function createTauriKvAdapter(connectionId: string): KvAdapter {
	const binaryByLabel = new Map<string, WireBytes>()

	function label(value: WireBytes): string {
		const shown = text(value)
		if (shown.startsWith(BASE64_PREFIX)) binaryByLabel.set(shown, value)
		return shown
	}

	function toWire(value: string): WireBytes {
		return binaryByLabel.get(value) ?? { encoding: 'utf_8', value }
	}

	function readValue(key: string, limit = 200) {
		return readWholeValue(
			async (position, pageLimit) =>
				unwrap(
					await commands.kvRead(connectionId, {
						key: toWire(key),
						...position,
						limit: pageLimit
					})
				).value,
			limit
		)
	}

	return {
		async scan(request) {
			const page = unwrap(
				await commands.kvScan(connectionId, {
					cursor: Number(request.cursor),
					pattern: request.pattern ?? null,
					limit: request.count ?? null
				})
			)
			return {
				cursor: String(page.cursor),
				keys: page.keys.flatMap(function (key) {
					const type = toValueType(key.dataType)
					return type ? [{ name: label(key.key), type, ttlMs: key.ttlMs }] : []
				})
			}
		},

		async getValue(key, options) {
			const value = await readValue(key, options?.limit)
			switch (value.type) {
				case 'string':
					return {
						type: 'string',
						value: label(value.value),
						truncated: value.truncated
					}
				case 'hash':
					return {
						type: 'hash',
						entries: value.entries.map(function (entry) {
							return { field: label(entry.field), value: label(entry.value) }
						}),
						truncated: value.cursor !== 0
					}
				case 'list':
					return {
						type: 'list',
						items: value.items.map(label),
						total: value.total_items,
						truncated: value.has_more
					}
				case 'set':
					return {
						type: 'set',
						members: value.members.map(label),
						truncated: value.cursor !== 0
					}
				case 'sorted_set':
					return {
						type: 'zset',
						members: value.members.map(function (member) {
							return { member: label(member.member), score: member.score }
						}),
						truncated: value.cursor !== 0
					}
			}
		},

		async setValue(key, value) {
			if (value.truncated) throw new Error(PARTIAL_VALUE_ERROR)
			if (value.type === 'string') {
				unwrap(
					await commands.kvSetString(connectionId, toWire(key), toWire(value.value), true)
				)
				return
			}
			const previous = await this.getValue(key, { limit: Number.POSITIVE_INFINITY })
			if (previous.truncated) throw new Error(PARTIAL_VALUE_ERROR)
			if (value.type === 'hash' && previous.type === 'hash') {
				const nextFields = new Set(value.entries.map((entry) => entry.field))
				for (const entry of previous.entries) {
					if (!nextFields.has(entry.field)) {
						unwrap(
							await commands.kvHashDelete(
								connectionId,
								toWire(key),
								toWire(entry.field)
							)
						)
					}
				}
				for (const entry of value.entries) {
					unwrap(
						await commands.kvHashSet(
							connectionId,
							toWire(key),
							toWire(entry.field),
							toWire(entry.value)
						)
					)
				}
				return
			}
			if (value.type === 'list' && previous.type === 'list') {
				const sharedLength = Math.min(previous.items.length, value.items.length)
				for (let index = 0; index < sharedLength; index += 1) {
					if (previous.items[index] !== value.items[index]) {
						unwrap(
							await commands.kvListSet(
								connectionId,
								toWire(key),
								index,
								toWire(value.items[index])
							)
						)
					}
				}
				for (
					let index = previous.items.length - 1;
					index >= value.items.length;
					index -= 1
				) {
					unwrap(await commands.kvListRemoveAt(connectionId, toWire(key), index))
				}
				for (const item of value.items.slice(previous.items.length)) {
					unwrap(
						await commands.kvListPush(connectionId, toWire(key), toWire(item), false)
					)
				}
				return
			}
			if (value.type === 'set' && previous.type === 'set') {
				const before = new Set<string>(previous.members)
				const after = new Set<string>(value.members)
				for (const member of before) {
					if (!after.has(member))
						unwrap(
							await commands.kvSetRemove(connectionId, toWire(key), toWire(member))
						)
				}
				for (const member of after) {
					if (!before.has(member))
						unwrap(await commands.kvSetAdd(connectionId, toWire(key), toWire(member)))
				}
				return
			}
			if (value.type === 'zset' && previous.type === 'zset') {
				const after = new Set(value.members.map((member) => member.member))
				for (const member of previous.members) {
					if (!after.has(member.member)) {
						unwrap(
							await commands.kvSortedSetRemove(
								connectionId,
								toWire(key),
								toWire(member.member)
							)
						)
					}
				}
				for (const member of value.members) {
					unwrap(
						await commands.kvSortedSetAdd(
							connectionId,
							toWire(key),
							toWire(member.member),
							member.score
						)
					)
				}
				return
			}
			throw new Error('Changing the Redis value type is not supported.')
		},

		async setTtl(key, ttlMs) {
			unwrap(await commands.kvSetTtl(connectionId, toWire(key), ttlMs))
		},

		async deleteKey(key) {
			unwrap(await commands.kvDeleteKey(connectionId, toWire(key)))
		},

		async execute(command, confirmation): Promise<KvCommandResult> {
			const startedAt = performance.now()
			const value = unwrap(
				await commands.kvExecuteRaw(connectionId, command, confirmation ?? null)
			)
			return {
				command,
				value: renderRawResult(value),
				durationMs: performance.now() - startedAt,
				executedAt: Date.now()
			}
		}
	}
}
