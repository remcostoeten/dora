import type { DatabaseType } from '@studio/features/connections/types'
import type { ExactValue } from '@studio/lib/bindings'

/** How a column's values compare. The `sqlite` kinds follow the affinity of the declared type. */
export type ValueKind = 'integer' | 'text' | 'boolean' | 'sqlite' | 'sqlite-integer' | 'sqlite-text'

const INTEGER_TYPE =
	/^(?:u?(?:tiny|small|medium|big)?int|u?integer|int[248]|(?:small|big)?serial)(?: unsigned)?(?: zerofill)?$/
const TEXT_TYPE =
	/^(?:uuid|uniqueidentifier|string|bpchar|(?:tiny|medium|long)?text|n?(?:var)?char|character(?: varying)?)$/
const BOOLEAN_TYPE = /^(?:bool|boolean|bit)$/
const DIGITS = /^-?\d+$/

const POSTGRES_KEY_KINDS: Partial<Record<number, ValueKind>> = {
	20: 'integer',
	21: 'integer',
	23: 'integer',
	25: 'text',
	1042: 'text',
	1043: 'text',
	2950: 'text'
}

function isSqliteFamily(databaseType?: DatabaseType) {
	return databaseType === 'sqlite' || databaseType === 'libsql' || databaseType === 'd1'
}

/**
 * @name valueKind
 * @description Classifies a declared column type by how its values can be sent back for an exact comparison. Returns null when the shown text does not round-trip.
 * @example
 * valueKind('bigint(20) unsigned', 'mysql')
 */
export function valueKind(type: string, databaseType?: DatabaseType): ValueKind | null {
	const name = type
		.toLowerCase()
		.replace(/\([^)]*\)/g, '')
		.replace(/\s+/g, ' ')
		.trim()
	if (isSqliteFamily(databaseType)) {
		if (name.includes('int')) return 'sqlite-integer'
		return /char|clob|text/.test(name) ? 'sqlite-text' : 'sqlite'
	}
	if (INTEGER_TYPE.test(name)) return 'integer'
	if (databaseType === 'mssql' && name === 'text') return null
	if (TEXT_TYPE.test(name)) return 'text'
	return BOOLEAN_TYPE.test(name) ? 'boolean' : null
}

/**
 * @name postgresKeyKind
 * @description Classifies a key by the type OID the server sent with the result, which is the base type for a domain.
 * @example
 * postgresKeyKind(2950)
 */
export function postgresKeyKind(typeOid: number): ValueKind | null {
	return POSTGRES_KEY_KINDS[typeOid] ?? null
}

function bigInteger(text: string, databaseType?: DatabaseType): ExactValue | null {
	// D1 rounds integers past 2^53 before they reach Dora.
	return databaseType === 'd1' ? null : { value: text, integer: true }
}

/**
 * @name toExactValue
 * @description Turns a shown value into one the database can compare without loss, or null when it cannot.
 * @example
 * toExactValue('integer', '9007199254740993', 'mysql')
 */
export function toExactValue(
	kind: ValueKind | null,
	value: unknown,
	databaseType?: DatabaseType
): ExactValue | null {
	if (!kind) return null
	const isSqlite = isSqliteFamily(databaseType)
	if (typeof value === 'number') {
		const comparable = kind === 'integer' || isSqlite
		return comparable && Number.isSafeInteger(value) ? { value, integer: false } : null
	}
	if (typeof value === 'boolean') {
		return kind === 'boolean' || isSqlite ? { value, integer: false } : null
	}
	if (typeof value !== 'string') return null
	if (kind === 'integer') return DIGITS.test(value) ? { value, integer: true } : null
	// Postgres prints booleans as t and f when it answers a simple query.
	if (kind === 'boolean') return /^[tf]$/.test(value) ? { value, integer: false } : null
	if (kind === 'text' || kind === 'sqlite-text') return { value, integer: false }
	const isBigInteger = DIGITS.test(value) && !Number.isSafeInteger(Number(value))
	if (!isBigInteger) return { value, integer: false }
	return kind === 'sqlite-integer' ? bigInteger(value, databaseType) : null
}
