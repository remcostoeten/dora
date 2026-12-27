import type { DatabaseSchema } from '@studio/lib/bindings'
import type { PostgresQueryable } from '../postgres-database'
import { quoteIdent } from './seed'

type Row = Record<string, unknown>

type ClearedReference = {
	table: string
	column: string
	keyColumn: string
	key: unknown
	value: unknown
}

export type DeleteSideEffects = {
	rows: { table: string; row: Row }[]
	references: ClearedReference[]
}

/**
 * @name readDeleteSideEffects
 * @description Reads what deleting rows takes with it, before the delete runs: the rows that cascade, parents first, and the optional references that become NULL.
 * @example
 * const effects = await readDeleteSideEffects(tx, schema, 'customers', 'id', [1])
 */
export async function readDeleteSideEffects(
	db: PostgresQueryable,
	schema: DatabaseSchema,
	tableName: string,
	keyColumn: string,
	keys: unknown[]
): Promise<DeleteSideEffects> {
	const effects: DeleteSideEffects = { rows: [], references: [] }
	const seen = new Set(keys.map((key) => `${tableName}:${key}`))
	const deleted = await selectWhereIn(db, tableName, keyColumn, keys)
	const queue = [{ table: tableName, rows: deleted }]

	for (const parent of queue) {
		for (const child of schema.tables) {
			const childKey = child.primary_key_columns?.[0]
			if (!childKey || child.schema !== 'public') continue
			for (const column of child.columns) {
				const target = column.foreign_key
				if (target?.referenced_table !== parent.table) continue
				const values = parent.rows.map((row) => row[target.referenced_column])
				const matches = await selectWhereIn(db, child.name, column.name, values)
				const rows = matches.filter((row) => !seen.has(`${child.name}:${row[childKey]}`))
				if (column.is_nullable) {
					for (const row of rows) {
						effects.references.push({
							table: child.name,
							column: column.name,
							keyColumn: childKey,
							key: row[childKey],
							value: row[column.name]
						})
					}
					continue
				}
				for (const row of rows) {
					seen.add(`${child.name}:${row[childKey]}`)
					effects.rows.push({ table: child.name, row })
				}
				if (rows.length > 0) queue.push({ table: child.name, rows })
			}
		}
	}
	return effects
}

/**
 * @name restoreDeleteSideEffects
 * @description Puts cascaded rows and cleared references back, after the deleted rows themselves were inserted again.
 * @example
 * await restoreDeleteSideEffects(tx, effects)
 */
export async function restoreDeleteSideEffects(db: PostgresQueryable, effects: DeleteSideEffects) {
	for (const { table, row } of effects.rows) {
		const columns = Object.keys(row)
		const values = columns.map((_, index) => `$${index + 1}`).join(', ')
		await db.query(
			`INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')}) VALUES (${values})`,
			columns.map((column) => toValue(row[column]))
		)
	}
	for (const reference of effects.references) {
		await db.query(
			`UPDATE ${quoteIdent(reference.table)} SET ${quoteIdent(reference.column)} = $1 WHERE ${quoteIdent(reference.keyColumn)} = $2`,
			[reference.value, reference.key]
		)
	}
}

function toValue(value: unknown): unknown {
	return value !== null && typeof value === 'object' ? JSON.stringify(value) : value
}

async function selectWhereIn(
	db: PostgresQueryable,
	table: string,
	column: string,
	values: unknown[]
): Promise<Row[]> {
	if (values.length === 0) return []
	const placeholders = values.map((_, index) => `$${index + 1}`).join(', ')
	const { rows } = await db.query<Row>(
		`SELECT * FROM ${quoteIdent(table)} WHERE ${quoteIdent(column)} IN (${placeholders})`,
		values
	)
	return rows
}
