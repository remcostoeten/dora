import {
	getColumnSqlIdentifier,
	getTableSqlIdentifier,
	type TableDialect
} from '@studio/shared/utils/table-ref'
import type { ColumnFormData } from '../components/add-column-dialog'

/**
 * @name buildAddColumnSql
 * @description Builds the statement that adds a column to the table a ref
 * points at, quoted for the given dialect. SQL Server takes `ADD` without the
 * `COLUMN` keyword.
 *
 * @example
 * buildAddColumnSql('auth.users', { name: 'age', type: 'INTEGER', nullable: true, defaultValue: '' }, 'postgres')
 * // 'ALTER TABLE "auth"."users" ADD COLUMN "age" INTEGER'
 */
export function buildAddColumnSql(
	tableRef: string,
	column: ColumnFormData,
	dialect?: TableDialect
): string {
	const add = dialect === 'mssql' ? 'ADD' : 'ADD COLUMN'
	const defaultValue = column.defaultValue.trim()
	return [
		`ALTER TABLE ${getTableSqlIdentifier(tableRef, dialect)}`,
		`${add} ${getColumnSqlIdentifier(column.name, dialect)} ${column.type}`,
		column.nullable ? '' : 'NOT NULL',
		defaultValue ? `DEFAULT ${defaultValue}` : ''
	]
		.filter(Boolean)
		.join(' ')
}
