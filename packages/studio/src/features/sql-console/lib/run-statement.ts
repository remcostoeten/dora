import { toast } from '@studio/shared/ui/notifier'

export type StatementLookup =
	| { status: 'found'; text: string }
	| { status: 'none' | 'several' | 'unclear' }

/**
 * @name runStatement
 * @description Runs the statement a lookup found, or tells the user why nothing ran.
 *
 * @example
 * runStatement(findSqlStatementAtLine(sql, line), onExecute)
 */
export function runStatement(lookup: StatementLookup, run: (code: string) => void): void {
	if (lookup.status === 'found') {
		run(lookup.text)
		return
	}
	if (lookup.status === 'none') {
		toast.info('There is no statement on this line')
		return
	}
	toast.error(
		lookup.status === 'several'
			? 'More than one statement on this line. Select the one to run.'
			: 'Cannot tell where this statement ends. Select the part to run.'
	)
}
