import {
	queueCellWrites,
	queueRowDeletes,
	type CellWriteOutcome,
	type RowDeleteOutcome,
	type RowWriteQueue
} from '@studio/core/data-provider/row-write-queue'
import type { SqlQueryResult } from '../types'
import { resultOverlay } from './patch-query-result'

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

const queues = new WeakMap<SqlQueryResult, RowWriteQueue>()

function getQueue(result: SqlQueryResult): RowWriteQueue {
	const { base } = resultOverlay(result)
	const queue: RowWriteQueue = queues.get(base) ?? new Map()
	queues.set(base, queue)
	return queue
}

/**
 * @name hasQueuedWrites
 * @description Tells whether a result still shows edits or deletes the database has not confirmed.
 * @example
 * if (hasQueuedWrites(tab.result)) return
 */
export function hasQueuedWrites(result: SqlQueryResult): boolean {
	const queue = queues.get(resultOverlay(result).base)
	return queue !== undefined && queue.size > 0
}

/**
 * @name writeResultEdit
 * @description Shows an edit at once and sends it after the earlier writes of its row. A failed or dropped edit gives the cell back its confirmed value, unless a newer edit is waiting.
 * @example
 * const outcome = await writeResultEdit({ result, index, column, previous, value, isCurrent, paint, send })
 */
export async function writeResultEdit(request: EditRequest): Promise<CellWriteOutcome> {
	const { result, index, column, previous, value, isCurrent, paint, send } = request
	const [outcome] = await queueCellWrites({
		queue: getQueue(result),
		cells: [{ key: index, column, previous, value }],
		isCurrent,
		paint: ([cell]) => paint(cell.value),
		send: (cells) => Promise.allSettled(cells.map((cell) => send(cell.previous)))
	})
	return outcome
}

/**
 * @name writeResultDelete
 * @description Hides a row at once, drops its edits that were not sent and deletes it after the one that was.
 * @example
 * const outcome = await writeResultDelete({ result, index, isCurrent, setHidden, send })
 */
export function writeResultDelete(request: DeleteRequest): Promise<RowDeleteOutcome<unknown>> {
	const { result, index, isCurrent, setHidden, send } = request
	return queueRowDeletes({
		queue: getQueue(result),
		keys: [index],
		isCurrent,
		hide: () => setHidden(true),
		restore: () => setHidden(false),
		send
	})
}
