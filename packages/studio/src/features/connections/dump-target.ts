import type { Connection } from './types'

export type DumpTarget = { kind: 'file'; extension: string; label: string } | { kind: 'directory' }

/**
 * @name resolveDumpTarget
 * @description Where a dump of this engine lands: a single file, or for
 * DuckDB, whose EXPORT DATABASE writes schema and data files side by side, a
 * folder. Only a .sql dump can be restored by running it as statements.
 *
 * @example
 * resolveDumpTarget(connection) // { kind: 'file', extension: 'sql', label: 'SQL dump' }
 */
export function resolveDumpTarget(connection: Pick<Connection, 'type'>): DumpTarget {
	switch (connection.type) {
		case 'duckdb':
			return { kind: 'directory' }
		case 'sqlite':
			return { kind: 'file', extension: 'sqlite', label: 'SQLite database' }
		default:
			return { kind: 'file', extension: 'sql', label: 'SQL dump' }
	}
}

/**
 * @name isSqlDumpTarget
 * @description Whether a dump is a .sql file that a restore can run back as statements.
 *
 * @example
 * isSqlDumpTarget(resolveDumpTarget(connection))
 */
export function isSqlDumpTarget(target: DumpTarget): boolean {
	return target.kind === 'file' && target.extension === 'sql'
}
