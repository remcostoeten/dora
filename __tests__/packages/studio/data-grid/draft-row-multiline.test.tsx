import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it } from 'vitest'
import { DraftRow } from '@studio/features/database-studio/components/data-grid/draft-row'

const COLUMNS = [{ name: 'note', type: 'text', nullable: true, primaryKey: false }]

function Harness() {
	const [draftRow, setDraftRow] = useState<Record<string, unknown>>({ note: 'one\r\ntwo' })
	return (
		<>
			<table>
				<tbody>
					<DraftRow
						columns={COLUMNS}
						draftRow={draftRow}
						getColumnWidth={() => undefined}
						onDraftChange={(name, value) => setDraftRow({ ...draftRow, [name]: value })}
						variant='top'
					/>
				</tbody>
			</table>
			<output>{JSON.stringify(draftRow.note)}</output>
		</>
	)
}

it('keeps line breaks when a duplicated row is edited', () => {
	render(<Harness />)
	const field = screen.getByRole('textbox')
	expect(field.tagName).toBe('TEXTAREA')
	fireEvent.change(field, { target: { value: 'one\ntwo!' } })
	expect(screen.getByRole('status').textContent).toBe(JSON.stringify('one\r\ntwo!'))
})
