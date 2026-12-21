import { useState } from 'react'
import type { useDataMutation } from '@studio/core/data-provider'
import type { useToast } from '@studio/shared/ui/use-toast'
import type { ColumnDefinition } from '../types'
import {
	importRows,
	isCleanImport,
	type ImportCounts,
	type ImportRequest,
	type ImportSummary
} from '../utils/row-import'
import type { OpenTable } from './use-table-writes'

/** The table that was open when an import dialog opened. Its rows go there, whatever opens next. */
export type ImportTarget = {
	connectionId: string
	tableName: string
	label: string
	columns: ColumnDefinition[]
	chunkSize: number
}

type Args = Pick<ReturnType<typeof useDataMutation>, 'insertImportedRows' | 'finishImport'> &
	Pick<ReturnType<typeof useToast>, 'toast'> & {
		openTable: (connectionId: string, tableName: string) => OpenTable
	}

function describeCounts({ saved, failed, unknown, notAttempted }: ImportCounts): string {
	return `${saved} saved, ${failed} failed, ${unknown} unknown, ${notAttempted} not attempted.`
}

/**
 * @name useTableImport
 * @description Imports rows into the table a dialog was opened for. Refreshes only that table, and reloads the grid only while that table is on screen.
 *
 * @example
 * const { importTarget, setImportTarget, importInto } = useTableImport({ openTable, insertImportedRows, finishImport, toast })
 * const summary = await importInto(importTarget, request)
 */
export function useTableImport({ openTable, insertImportedRows, finishImport, toast }: Args) {
	const [importTarget, setImportTarget] = useState<ImportTarget | null>(null)

	async function importInto(
		target: ImportTarget,
		request: ImportRequest
	): Promise<ImportSummary> {
		const table = openTable(target.connectionId, target.tableName)
		const summary = await importRows(request, {
			chunkSize: target.chunkSize,
			insert: (rows) => insertImportedRows(target, rows)
		})
		if (summary.saved + summary.unknown > 0) {
			finishImport(target)
			table.reload()
		}
		if (!isCleanImport(summary)) {
			toast({
				title: summary.wasCancelled
					? `Cancelled adding rows to ${target.label}`
					: `Problems while adding rows to ${target.label}`,
				description: describeCounts(summary),
				variant: summary.wasCancelled ? 'default' : 'destructive'
			})
		}
		return summary
	}

	return { importTarget, setImportTarget, importInto }
}
