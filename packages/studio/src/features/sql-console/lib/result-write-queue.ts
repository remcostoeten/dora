import type { SqlQueryResult } from '../types'
import { resultOverlay } from './patch-query-result'

type QueuedEdit = { value: unknown; superseded: boolean }
type CellQueue = { confirmed: unknown; waiting: QueuedEdit[] }
type RowQueue = { tail?: Promise<void>; cells: Map<string, CellQueue> }

type ResultRow = {
	result: SqlQueryResult
	/** Offset of the row in the original result. */
	index: number
	/** False once the tab is closed or a new query started, which drops writes that were not sent. */
	isCurrent: () => boolean
}

type EditRequest = ResultRow & {
	column: string
	previous: unknown
	value: unknown
	paint: (value: unknown) => void
	/** Receives the value the database holds as far as is known when the edit is sent. */
	send: (previous: unknown) => Promise<unknown>
}

type DeleteRequest = ResultRow & {
	setHidden: (hidden: boolean) => void
	send: () => Promise<unknown>
}

export type WriteOutcome =
	| { status: 'saved' }
	/** Never sent: a delete of the row, a closed tab or a new query came first. */
	| { status: 'dropped'; superseded: boolean }
	| { status: 'failed'; error: unknown; confirmed: unknown; canRetry: boolean }

const queues = new WeakMap<SqlQueryResult, Map<number, RowQueue>>()

function openRow({ result, index }: ResultRow) {
	const { base } = resultOverlay(result)
	const rows = queues.get(base) ?? new Map<number, RowQueue>()
	queues.set(base, rows)
	const row: RowQueue = rows.get(index) ?? { cells: new Map() }
	rows.set(index, row)

	function takeTurn() {
		const previous = row.tail
		let finish = () => {}
		const turn = new Promise<void>((resolve) => {
			finish = resolve
		})
		row.tail = turn
		function release() {
			finish()
			if (row.tail !== turn) return
			rows.delete(index)
			if (!rows.size) queues.delete(base)
		}
		return { previous, release }
	}

	return { row, takeTurn }
}

/**
 * @name hasQueuedWrites
 * @description Tells whether a result still shows edits or deletes the database has not confirmed.
 * @example
 * if (hasQueuedWrites(tab.result)) return
 */
export function hasQueuedWrites(result: SqlQueryResult): boolean {
	return queues.has(resultOverlay(result).base)
}

/**
 * @name writeResultEdit
 * @description Shows an edit at once and sends it after the earlier writes of its row. A failed or dropped edit gives the cell back its confirmed value, unless a newer edit is waiting.
 * @example
 * const outcome = await writeResultEdit({ result, index, column, previous, value, isCurrent, paint, send })
 */
export async function writeResultEdit(request: EditRequest): Promise<WriteOutcome> {
	const { row, takeTurn } = openRow(request)
	const cell: CellQueue = row.cells.get(request.column) ?? {
		confirmed: request.previous,
		waiting: []
	}
	row.cells.set(request.column, cell)
	const edit: QueuedEdit = { value: request.value, superseded: false }
	cell.waiting.push(edit)
	const { previous, release } = takeTurn()
	request.paint(request.value)

	function settle() {
		cell.waiting = cell.waiting.filter((waiting) => waiting !== edit)
		const isLast = cell.waiting.length === 0
		if (isLast) row.cells.delete(request.column)
		return isLast
	}

	function revert() {
		const isLast = settle()
		if (isLast) request.paint(cell.confirmed)
		return isLast
	}

	try {
		if (previous) await previous
		if (edit.superseded || !request.isCurrent()) {
			revert()
			return { status: 'dropped', superseded: edit.superseded }
		}
		await request.send(cell.confirmed)
		cell.confirmed = request.value
		settle()
		return { status: 'saved' }
	} catch (error) {
		const isLast = revert()
		return {
			status: 'failed',
			error,
			confirmed: cell.confirmed,
			canRetry: isLast && !edit.superseded
		}
	} finally {
		release()
	}
}

/**
 * @name writeResultDelete
 * @description Hides a row at once, drops its edits that were not sent and deletes it after the one that was.
 * @example
 * const outcome = await writeResultDelete({ result, index, isCurrent, setHidden, send })
 */
export async function writeResultDelete(request: DeleteRequest): Promise<WriteOutcome> {
	const { row, takeTurn } = openRow(request)
	for (const cell of row.cells.values()) {
		for (const edit of cell.waiting) edit.superseded = true
	}
	const { previous, release } = takeTurn()
	request.setHidden(true)
	try {
		if (previous) await previous
		if (!request.isCurrent()) {
			request.setHidden(false)
			return { status: 'dropped', superseded: false }
		}
		await request.send()
		return { status: 'saved' }
	} catch (error) {
		request.setHidden(false)
		return { status: 'failed', error, canRetry: false, confirmed: undefined }
	} finally {
		release()
	}
}
