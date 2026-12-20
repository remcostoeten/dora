import type { TableInfo } from '@studio/lib/bindings'
import { getColumnSqlIdentifier, getTableSqlIdentifier } from '@studio/shared/utils/table-ref'

type TableInfoQueries = {
	size: string
	stats: string
	dateRange: string | null
}

function quoteLiteral(value: string): string {
	return `'${value.split("'").join("''")}'`
}

function isDateColumn(dataType: string): boolean {
	const type = dataType.toLowerCase()
	return type.includes('timestamp') || type.includes('datetime') || type === 'date'
}

/**
 * @name buildTableInfoQueries
 * @description Builds the PostgreSQL queries behind the table info dialog:
 * sizes, vacuum statistics and, when the table has a date column, its range.
 *
 * @example
 * const { size, stats, dateRange } = buildTableInfoQueries(table)
 */
export function buildTableInfoQueries(table: TableInfo): TableInfoQueries {
	const identifier = getTableSqlIdentifier(table, 'postgres')
	const relation = quoteLiteral(identifier)
	const dateColumn = table.columns.find((column) => isDateColumn(column.data_type))
	const dateId = dateColumn ? getColumnSqlIdentifier(dateColumn.name, 'postgres') : null

	return {
		size: `
          SELECT
            pg_table_size(${relation}) as table_size,
            pg_indexes_size(${relation}) as index_size,
            pg_total_relation_size(${relation}) as total_size
        `,
		stats: `
          SELECT
            n_live_tup as row_count,
            n_dead_tup as dead_tuples,
            last_vacuum,
            last_analyze
          FROM pg_stat_user_tables
          WHERE schemaname = ${quoteLiteral(table.schema)}
            AND relname = ${quoteLiteral(table.name)}
        `,
		dateRange: dateId
			? `SELECT MIN(${dateId}) as first_date, MAX(${dateId}) as last_date FROM ${identifier}`
			: null
	}
}
