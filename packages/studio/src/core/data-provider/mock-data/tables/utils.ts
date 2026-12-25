const LATEST_DATE = Date.UTC(2026, 11, 1)
const DAY_MS = 86_400_000

/**
 * @name createSampleValues
 * @description Creates generators that give the same values on every load, so the sample rows match a demo database that was stored earlier. Each file uses its own seed, which keeps its rows the same when another file changes.
 * @example
 * const { randomFrom } = createSampleValues('customers')
 */
export function createSampleValues(seed: string) {
	let state = 0
	for (const character of seed) state = (Math.imul(state, 31) + character.charCodeAt(0)) | 0

	// Mulberry32, a small seeded generator.
	function random(): number {
		state = (state + 0x6d2b79f5) | 0
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
	}

	return {
		random,
		randomFrom<T>(values: T[]): T {
			return values[Math.floor(random() * values.length)]
		},
		randomDate(daysAgo: number): string {
			return new Date(Math.floor(LATEST_DATE - random() * daysAgo * DAY_MS)).toISOString()
		},
		randomInt(min: number, max: number): number {
			return Math.floor(random() * (max - min + 1)) + min
		},
		randomFloat(min: number, max: number, decimals: number = 2): number {
			return parseFloat((random() * (max - min) + min).toFixed(decimals))
		}
	}
}

/**
 * @name money
 * @description Formats an amount the way Postgres returns a numeric(…, 2) column, so fixtures match query results exactly.
 * @example
 * money(321.5)
 */
export function money(value: number): string {
	return value.toFixed(2)
}
