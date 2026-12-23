import type { Results } from '@electric-sql/pglite'

export type PostgresQueryable = {
	query<T>(sql: string, params?: unknown[]): Promise<Results<T>>
	exec(sql: string): Promise<Results[]>
}

export type PostgresDatabase = PostgresQueryable & {
	transaction<T>(run: (tx: PostgresQueryable) => Promise<T>): Promise<T>
}
