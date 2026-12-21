import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { usePendingEdits } from '@studio/core/pending-edits'
import { AddRecordDialog } from '@studio/features/database-studio/components/add-record-dialog'
import { useDatabaseStudioDraftRow } from '@studio/features/database-studio/hooks/use-database-studio-draft-row'
import { useDatabaseStudioEdits } from '@studio/features/database-studio/hooks/use-database-studio-edits'
import type { ColumnDefinition, TableData } from '@studio/features/database-studio/types'

const TABLE = 'public.items'
const COLUMNS: ColumnDefinition[] = [
	{ name: 'id', type: 'integer', nullable: false, primaryKey: true },
	{ name: 'title', type: 'text', nullable: false, primaryKey: false },
	{ name: 'note', type: 'text', nullable: true, primaryKey: false },
	{ name: 'slug', type: 'text', nullable: false, primaryKey: false },
	{ name: 'meta', type: 'jsonb', nullable: true, primaryKey: false },
	{ name: 'scores', type: 'integer[]', nullable: true, primaryKey: false },
	{ name: 'big', type: 'int8', nullable: false, primaryKey: false },
	{ name: 'price', type: 'numeric', nullable: true, primaryKey: false },
	{ name: 'body', type: 'text', nullable: true, primaryKey: false }
]
const ROW = {
	id: 1,
	title: 'First',
	note: '',
	slug: '',
	meta: { a: 1 },
	scores: [1, 2],
	big: '9007199254740993',
	price: '0.12345678901234567890',
	body: 'one\r\ntwo'
}

function createMocks() {
	return {
		updateCells: { mutateAsync: vi.fn().mockResolvedValue(undefined) },
		insertRow: { mutateAsync: vi.fn() },
		track: vi.fn(),
		notifyActionFailure: vi.fn()
	}
}

type Props = {
	connectionId: string
	mocks: ReturnType<typeof createMocks>
	tableId?: string
}

function Harness({ connectionId, mocks, tableId = TABLE }: Props) {
	const [tableData, setTableData] = useState<TableData | null>({
		columns: COLUMNS,
		rows: [ROW],
		totalCount: 1,
		executionTime: 0
	})
	const [isOpen, setIsOpen] = useState(true)
	const [editing, setEditing] = useState<{
		primaryKeyColumn: string
		primaryKeyValue: unknown
		originalRow: Record<string, unknown>
	} | null>({ primaryKeyColumn: 'id', primaryKeyValue: 1, originalRow: ROW })
	const [initialData, setInitialData] = useState<Record<string, unknown> | undefined>(ROW)
	const [mode, setMode] = useState<'add' | 'duplicate' | 'edit'>('edit')
	const [draftRow, setDraftRow] = useState<Record<string, unknown> | null>(null)
	const [draftInsertIndex, setDraftInsertIndex] = useState<number | null>(null)
	const pending = usePendingEdits(connectionId)

	const edits = useDatabaseStudioEdits({
		...pending,
		activeConnectionId: connectionId,
		tableId,
		tableRefName: tableId,
		tableData,
		updateCell: { mutateAsync: vi.fn() },
		updateCells: mocks.updateCells,
		setTableData,
		setIsApplyingEdits: vi.fn(),
		loadTableData: vi.fn(),
		trackCellMutation: vi.fn(),
		trackBatchCellMutation: mocks.track,
		notifyMissingPrimaryKey: vi.fn(),
		notifyActionFailure: mocks.notifyActionFailure
	})
	const draft = useDatabaseStudioDraftRow({
		activeConnectionId: connectionId,
		tableId,
		tableRefName: tableId,
		tableData,
		draftRow,
		draftInsertIndex,
		addDialogMode: mode,
		editingRowState: editing,
		onCellsEdit: edits.handleCellsEdit,
		insertRow: mocks.insertRow,
		onLoadTableData: vi.fn(),
		setTableData,
		setDraftRow,
		setDraftInsertIndex,
		setEditingRowState: setEditing,
		setDuplicateInitialData: setInitialData,
		setAddDialogMode: setMode,
		setShowAddDialog: setIsOpen,
		notifyActionFailure: mocks.notifyActionFailure,
		onRowsAdded: vi.fn()
	})

	return (
		<>
			<output aria-label='Staged'>
				{JSON.stringify(
					pending
						.getEditsForTable(tableId)
						.map((edit) => [edit.columnName, edit.oldValue, edit.newValue])
				)}
			</output>
			<output aria-label='Draft'>{JSON.stringify([draftRow, draftInsertIndex])}</output>
			<button type='button' onClick={() => pending.setDryEditMode(true)}>
				Dry
			</button>
			<button
				type='button'
				onClick={() => {
					setDraftRow({ title: 'typed', big: 'not yet a number' })
					setDraftInsertIndex(1)
				}}
			>
				Type draft
			</button>
			<button type='button' onClick={draft.handleDraftSave}>
				Save draft
			</button>
			<AddRecordDialog
				open={isOpen}
				onOpenChange={setIsOpen}
				columns={COLUMNS}
				onSubmit={draft.handleAddRecordSubmit}
				initialData={initialData}
				mode={mode}
			/>
		</>
	)
}

function getField(column: string) {
	return screen.getByLabelText(new RegExp(`^${column}`))
}

async function retype(user: ReturnType<typeof userEvent.setup>, column: string, text: string) {
	await user.clear(getField(column))
	if (text) await user.type(getField(column), text.replace(/[{[]/g, '$&$&'))
}

function getSubmittedCells(mocks: ReturnType<typeof createMocks>) {
	const cells: { columnName: string; newValue: unknown }[] =
		mocks.updateCells.mutateAsync.mock.calls[0][0].cells
	return Object.fromEntries(cells.map((cell) => [cell.columnName, cell.newValue]))
}

describe('Edit row dialog', () => {
	it('submits only the column the user changed', async () => {
		const user = userEvent.setup()
		const mocks = createMocks()
		render(<Harness connectionId='edit-one' mocks={mocks} />)

		await retype(user, 'title', 'Second')
		await retype(user, 'note', 'x')
		await retype(user, 'note', '')
		await user.click(screen.getByRole('button', { name: 'Save Changes' }))

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
		expect(getSubmittedCells(mocks)).toEqual({ title: 'Second' })
		expect(mocks.track).toHaveBeenCalledOnce()
	})

	it('keeps JSON, empty strings and large numbers exact in changed columns', async () => {
		const user = userEvent.setup()
		const mocks = createMocks()
		render(<Harness connectionId='edit-exact' mocks={mocks} />)

		expect(getField('meta')).toHaveValue('{"a":1}')
		await retype(user, 'title', '')
		await retype(user, 'meta', '{"a":{"b":[1,2]}}')
		await retype(user, 'scores', '[3,4]')
		await retype(user, 'big', '9007199254740995')
		await retype(user, 'price', '0.12345678901234567891')
		await user.click(screen.getByRole('button', { name: 'Save Changes' }))

		await waitFor(() => expect(mocks.updateCells.mutateAsync).toHaveBeenCalled())
		expect(getSubmittedCells(mocks)).toEqual({
			title: '',
			meta: { a: { b: [1, 2] } },
			scores: [3, 4],
			big: '9007199254740995',
			price: '0.12345678901234567891'
		})
	})

	it('keeps the line breaks of a multi-line value and saves on Enter', async () => {
		const user = userEvent.setup()
		const mocks = createMocks()
		render(<Harness connectionId='edit-multiline' mocks={mocks} />)

		await user.click(getField('body'))
		await user.keyboard('{Control>}{End}{/Control}!{Shift>}{Enter}{/Shift}three')
		expect(mocks.updateCells.mutateAsync).not.toHaveBeenCalled()
		await user.keyboard('{Enter}')

		await waitFor(() => expect(mocks.updateCells.mutateAsync).toHaveBeenCalledOnce())
		expect(getSubmittedCells(mocks)).toEqual({ body: 'one\r\ntwo!\r\nthree' })
	})

	it('stages the change in dry edit mode', async () => {
		const user = userEvent.setup()
		const mocks = createMocks()
		render(<Harness connectionId='edit-dry' mocks={mocks} />)

		act(() => screen.getByText('Dry').click())
		await retype(user, 'title', 'Staged')
		await user.click(screen.getByRole('button', { name: 'Save Changes' }))

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
		expect(mocks.updateCells.mutateAsync).not.toHaveBeenCalled()
		expect(screen.getByLabelText('Staged')).toHaveTextContent('[["title","First","Staged"]]')
	})

	it('stays open with the typed values when the save fails', async () => {
		const user = userEvent.setup()
		const mocks = createMocks()
		mocks.updateCells.mutateAsync.mockRejectedValue(new Error('duplicate key'))
		render(<Harness connectionId='edit-fail' mocks={mocks} />)

		await retype(user, 'title', 'Taken')
		await user.click(screen.getByRole('button', { name: 'Save Changes' }))

		await waitFor(() => expect(mocks.notifyActionFailure).toHaveBeenCalled())
		expect(getField('title')).toHaveValue('Taken')
	})
})

describe('draft row', () => {
	function saveDraft(mocks: ReturnType<typeof createMocks>) {
		let reject = (_error: Error) => {}
		mocks.insertRow.mutateAsync.mockReturnValue(
			new Promise((_resolve, rejectInsert) => {
				reject = rejectInsert
			})
		)
		act(() => screen.getByText('Type draft').click())
		act(() => screen.getByText('Save draft').click())
		expect(screen.getByLabelText('Draft')).toHaveTextContent('[null,null]')
		return () => act(async () => reject(new Error('violates check')))
	}

	it('comes back as typed when the insert fails', async () => {
		const mocks = createMocks()
		render(<Harness connectionId='draft-fail' mocks={mocks} />)

		await saveDraft(mocks)()

		expect(screen.getByLabelText('Draft')).toHaveTextContent(
			'[{"title":"typed","big":"not yet a number"},1]'
		)
	})

	it('does not come back in another table', async () => {
		const mocks = createMocks()
		const { rerender } = render(<Harness connectionId='draft-moved' mocks={mocks} />)

		const fail = saveDraft(mocks)
		rerender(<Harness connectionId='draft-moved' mocks={mocks} tableId='public.other' />)
		await fail()

		expect(screen.getByLabelText('Draft')).toHaveTextContent('[null,null]')
	})
})
