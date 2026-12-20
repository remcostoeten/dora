import { toast } from '@studio/shared/ui/notifier'

export const UNCLEAR_STATEMENT_MESSAGE =
	'Cannot tell where this statement ends. End each statement with a semicolon, or select the part to run.'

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
			: UNCLEAR_STATEMENT_MESSAGE
	)
}
