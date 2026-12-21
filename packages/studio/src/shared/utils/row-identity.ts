import { areValuesEqual } from './value-equality'

type Row = Record<string, unknown>

export type RowCell = { key: unknown; column: string; value: unknown }

/** The key the database knows a row under, kept only while its key cell shows another value. */
const databaseKeys = new WeakMap<Row, unknown>()

/** The key a row had before a saved key edit, so views that hold on to the row can recognise it. */
const formerKeys = new WeakMap<Row, unknown>()

/**
 * @name getDatabaseKey
 * @description Returns the primary key the database knows a row under. It differs from the shown key while a key edit is staged or not saved yet, so writes and lookups must use this one.
 * @example
 * const primaryKeyValue = getDatabaseKey(row, 'id')
 */
export function getDatabaseKey(row: Row, primaryKeyColumn: string): unknown {
	return databaseKeys.has(row) ? databaseKeys.get(row) : row[primaryKeyColumn]
}

/**
 * @name hasSameIdentity
 * @description Tells whether two row objects with equal values also stand for the same database row.
 * @example
 * if (hasSameIdentity(before, after)) return before
 */
export function hasSameIdentity(a: Row, b: Row): boolean {
	return (
		databaseKeys.has(a) === databaseKeys.has(b) && databaseKeys.get(a) === databaseKeys.get(b)
	)
}

/**
 * @name isSameDatabaseRow
 * @description Tells whether two versions of the rows on screen show the same database row, also when its key was changed and saved in between.
 * @example
 * isSameDatabaseRow(previousRows[2], rows[2], 'id')
 */
export function isSameDatabaseRow(before: Row, after: Row, primaryKeyColumn: string): boolean {
	if (before === after) return true
	const key = getDatabaseKey(before, primaryKeyColumn)
	return key === getDatabaseKey(after, primaryKeyColumn) || key === formerKeys.get(after)
}

/**
 * @name groupByRow
 * @description Collects cells into one patch per database key, so painting a batch looks at every row once.
 * @example
 * paintRows(rows, 'id', groupByRow([{ key: 1, column: 'name', value: 'Ada' }]))
 */
export function groupByRow(cells: RowCell[]): Map<unknown, Row> {
	const patches = new Map<unknown, Row>()
	for (const { key, column, value } of cells) {
		const patch = patches.get(key)
		if (patch) patch[column] = value
		else patches.set(key, { [column]: value })
	}
	return patches
}

/**
 * @name paintRows
 * @description Shows new cell values on the rows with the given database keys. A painted row keeps its database key, also when the key cell itself is painted. Returns the same array when nothing changed.
 * @example
 * paintRows(rows, 'id', new Map([[1, { id: 5 }]]))
 */
export function paintRows<Shown extends Row>(
	rows: Shown[],
	primaryKeyColumn: string,
	patches: Map<unknown, Row>
): Shown[] {
	if (patches.size === 0) return rows
	let isChanged = false
	const painted = rows.map((row) => {
		const key = getDatabaseKey(row, primaryKeyColumn)
		const patch = patches.get(key)
		if (!patch) return row
		if (Object.keys(patch).every((column) => areValuesEqual(row[column], patch[column])))
			return row
		isChanged = true
		const next: Shown = { ...row, ...patch }
		if (next[primaryKeyColumn] !== key) databaseKeys.set(next, key)
		if (formerKeys.has(row)) formerKeys.set(next, formerKeys.get(row))
		return next
	})
	return isChanged ? painted : rows
}

/**
 * @name rekeyRows
 * @description Records that the database now knows rows under other keys. All of them move at once, so two rows can pass a key on.
 * @example
 * const next = rekeyRows(rows, 'id', new Map([[1, 5]]))
 */
export function rekeyRows<Shown extends Row>(
	rows: Shown[],
	primaryKeyColumn: string,
	nextKeys: Map<unknown, unknown>
): Shown[] {
	if (nextKeys.size === 0) return rows
	return rows.map((row) => {
		const key = getDatabaseKey(row, primaryKeyColumn)
		if (!nextKeys.has(key)) return row
		const nextKey = nextKeys.get(key)
		const next = { ...row }
		if (next[primaryKeyColumn] !== nextKey) databaseKeys.set(next, nextKey)
		formerKeys.set(next, key)
		return next
	})
}

/**
 * @name confirmRow
 * @description Returns a row with the given cells as the database holds them, including its key.
 * @example
 * const stored = confirmRow(row, 'id', { name: 'Ada' })
 */
export function confirmRow(row: Row, primaryKeyColumn: string, values: Row): Row {
	const key = getDatabaseKey(row, primaryKeyColumn)
	const painted = paintRows([row], primaryKeyColumn, new Map([[key, values]]))
	if (!(primaryKeyColumn in values)) return painted[0]
	return rekeyRows(painted, primaryKeyColumn, new Map([[key, values[primaryKeyColumn]]]))[0]
}
