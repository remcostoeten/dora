import type { RowCell } from '@studio/shared/utils/row-identity'

type QueuedEdit = { value: unknown; superseded: boolean }
type CellQueue = { confirmed: unknown; waiting: QueuedEdit[] }
type QueuedRow = {
	key: unknown
	tail?: Promise<void>
	cells: Map<string, CellQueue>
	deletes: number
}
type QueuedWrite = {
	row: QueuedRow
	column: string
	cell: CellQueue
	edit: QueuedEdit
}
type SentWrite = { previous: unknown; result: PromiseSettledResult<unknown> }

/** Rows with writes the database has not answered yet, by the key it knows them under. */
export type RowWriteQueue = Map<unknown, QueuedRow>

/** A cell on its way to the database, with the value the database holds as far as is known. */
export type ReadyCell = RowCell & { previous: unknown }

type CellWritesRequest = {
	queue: RowWriteQueue
	cells: ReadyCell[]
	/** A saved edit of this column moves its row to the new key. */
	keyColumn?: string
	/** False once writes that were not sent have to be dropped. */
	isCurrent?: () => boolean
	paint: (cells: RowCell[]) => void
	/** Settles every cell on its own, in the order it receives them. */
	send: (cells: ReadyCell[]) => Promise<PromiseSettledResult<unknown>[]>
	onKeysChange?: (nextKeys: Map<unknown, unknown>) => void
}

type RowDeletesRequest<Result> = {
	queue: RowWriteQueue
	keys: unknown[]
	isCurrent?: () => boolean
	hide: () => void
	/** Receives, per row, the database value of each cell that had an edit on its way. */
	restore: (confirmed: Record<string, unknown>[]) => void
	send: (keys: unknown[]) => Promise<Result>
}

export type CellWriteOutcome =
	/** The key the row had when the edit was sent, and the value the edit replaced. */
	| { status: 'saved'; key: unknown; previous: unknown }
	/** Never sent: a delete of the row came first, or the request was no longer current. */
	| { status: 'dropped'; superseded: boolean }
	| { status: 'failed'; error: unknown; confirmed: unknown; canRetry: boolean }

export type RowDeleteOutcome<Result> =
	| { status: 'saved'; result: Result; confirmed: Record<string, unknown>[] }
	| { status: 'dropped' }
	| { status: 'failed'; error: unknown }

function openRow(queue: RowWriteQueue, key: unknown): QueuedRow {
	const row = queue.get(key) ?? { key, cells: new Map(), deletes: 0 }
	queue.set(key, row)
	return row
}

function addEdit(queue: RowWriteQueue, { key, column, value, previous }: ReadyCell): QueuedWrite {
	const row = openRow(queue, key)
	const cell = row.cells.get(column) ?? { confirmed: previous, waiting: [] }
	row.cells.set(column, cell)
	const edit: QueuedEdit = { value, superseded: false }
	cell.waiting.push(edit)
	return { row, column, cell, edit }
}

function closeRow(queue: RowWriteQueue, row: QueuedRow) {
	if (queue.get(row.key) === row) queue.delete(row.key)
}

function takeTurn(queue: RowWriteQueue, turnRows: QueuedRow[]) {
	const rows = new Set(turnRows)
	const earlier = Array.from(rows).flatMap((row) => row.tail ?? [])
	let finish = () => {}
	const turn = new Promise<void>((resolve) => {
		finish = resolve
	})
	for (const row of rows) row.tail = turn

	function release() {
		finish()
		for (const row of rows) if (row.tail === turn) closeRow(queue, row)
	}

	return { earlier, release }
}

async function sendWrites(
	writes: QueuedWrite[],
	send: CellWritesRequest['send']
): Promise<Map<QueuedWrite, SentWrite>> {
	const cells = writes.map(({ row, column, cell, edit }) => ({
		key: row.key,
		column,
		value: edit.value,
		previous: cell.confirmed
	}))
	let results: PromiseSettledResult<unknown>[]
	try {
		results = await send(cells)
	} catch (reason) {
		results = cells.map(() => ({ status: 'rejected', reason }))
	}
	return new Map(
		writes.map((write, index) => [
			write,
			{ previous: cells[index].previous, result: results[index] }
		])
	)
}

/**
 * @name queueCellWrites
 * @description Shows edits at once and sends them after the earlier writes of their rows. A failed or dropped edit gives its cell back the confirmed value, unless a newer edit of that cell is waiting. Returns one outcome per cell.
 * @example
 * const [outcome] = await queueCellWrites({ queue, cells: [{ key: 1, column: 'name', previous: 'Ada', value: 'Grace' }], paint, send })
 */
export async function queueCellWrites(request: CellWritesRequest): Promise<CellWriteOutcome[]> {
	const { queue, cells, keyColumn, paint } = request
	const writes = cells.map((cell) => addEdit(queue, cell))
	// A row can take over a key only after the earlier writes of the row that has it now.
	const holders = cells.flatMap(({ column, value }) =>
		column === keyColumn ? (queue.get(value) ?? []) : []
	)
	const { earlier, release } = takeTurn(queue, [...writes.map(({ row }) => row), ...holders])
	paint(cells.map(({ key, column, value }) => ({ key, column, value })))

	try {
		if (earlier.length > 0) await Promise.all(earlier)
		const isCurrent = request.isCurrent?.() ?? true
		const ready = isCurrent ? writes.filter(({ edit }) => !edit.superseded) : []
		const sent = ready.length > 0 ? await sendWrites(ready, request.send) : new Map()

		const reverted: RowCell[] = []
		const outcomes = writes.map((write): CellWriteOutcome => {
			const { row, column, cell, edit } = write
			const answer: SentWrite | undefined = sent.get(write)
			const result = answer?.result
			if (result?.status === 'fulfilled') cell.confirmed = edit.value
			cell.waiting = cell.waiting.filter((waiting) => waiting !== edit)
			const isLast = cell.waiting.length === 0
			if (isLast) row.cells.delete(column)
			if (answer && result?.status === 'fulfilled') {
				return { status: 'saved', key: row.key, previous: answer.previous }
			}
			if (isLast) reverted.push({ key: row.key, column, value: cell.confirmed })
			if (result?.status === 'rejected') {
				return {
					status: 'failed',
					error: result.reason,
					confirmed: cell.confirmed,
					canRetry: isLast && !edit.superseded
				}
			}
			return { status: 'dropped', superseded: edit.superseded }
		})
		if (reverted.length > 0) paint(reverted)

		const moved = writes.filter(
			({ column }, index) => column === keyColumn && outcomes[index].status === 'saved'
		)
		if (moved.length > 0) {
			request.onKeysChange?.(new Map(moved.map(({ row, edit }) => [row.key, edit.value])))
			for (const { row } of moved) closeRow(queue, row)
			for (const { row, edit } of moved) {
				row.key = edit.value
				queue.set(row.key, row)
			}
		}
		return outcomes
	} finally {
		release()
	}
}

/**
 * @name queueRowDeletes
 * @description Hides rows at once, drops their edits that were not sent and deletes them after the ones that were. The rows come back when the delete fails.
 * @example
 * const outcome = await queueRowDeletes({ queue, keys: [1, 2], hide, restore, send })
 */
export async function queueRowDeletes<Result>(
	request: RowDeletesRequest<Result>
): Promise<RowDeleteOutcome<Result>> {
	const { queue, keys, hide, restore, send } = request
	const rows = keys.map((key) => openRow(queue, key))
	const editedCells = rows.map((row) => Array.from(row.cells))
	for (const row of rows) {
		row.deletes += 1
		for (const cell of row.cells.values()) {
			for (const edit of cell.waiting) edit.superseded = true
		}
	}
	const { earlier, release } = takeTurn(queue, rows)
	hide()

	function readConfirmed() {
		return editedCells.map((cells) =>
			Object.fromEntries(cells.map(([column, cell]) => [column, cell.confirmed]))
		)
	}

	try {
		if (earlier.length > 0) await Promise.all(earlier)
		if (request.isCurrent && !request.isCurrent()) {
			restore(readConfirmed())
			return { status: 'dropped' }
		}
		const result = await send(rows.map((row) => row.key))
		return { status: 'saved', result, confirmed: readConfirmed() }
	} catch (error) {
		restore(readConfirmed())
		return { status: 'failed', error }
	} finally {
		for (const row of rows) row.deletes -= 1
		release()
	}
}
