import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { KvValue } from '@studio/features/kv-studio/types'
import { ValueEditor } from '@studio/features/kv-studio/value-editor'

function renderEditor(value: KvValue) {
	const onSave = vi.fn()
	render(<ValueEditor value={value} onSave={onSave} />)
	return onSave
}

function saveButton() {
	return screen.getByRole('button', { name: 'Save value' })
}

describe('ValueEditor', () => {
	it.each<KvValue>([
		{ type: 'string', value: 'first bytes', truncated: true },
		{ type: 'list', items: ['a'], total: 500, truncated: true }
	])('does not save a partly loaded $type and says why', (value) => {
		const onSave = renderEditor(value)

		fireEvent.click(saveButton())

		expect(saveButton()).toBeDisabled()
		expect(onSave).not.toHaveBeenCalled()
		expect(screen.getByText(/only part of this value is loaded/i)).toBeInTheDocument()
	})

	it('keeps a score as typed and blocks saving while it is not a number', () => {
		const onSave = renderEditor({ type: 'zset', members: [{ member: 'a', score: 5 }] })
		const score = screen.getByLabelText('Score')

		for (const partial of ['', '-', '-1.']) {
			fireEvent.change(score, { target: { value: partial } })
			expect(score).toHaveValue(partial)
		}
		fireEvent.change(score, { target: { value: '-' } })
		expect(saveButton()).toBeDisabled()
		expect(screen.getByText('Every score must be a number.')).toBeInTheDocument()

		fireEvent.change(score, { target: { value: '-1.5' } })
		fireEvent.click(saveButton())
		expect(onSave).toHaveBeenCalledWith({
			type: 'zset',
			members: [{ member: 'a', score: -1.5 }]
		})
	})

	it('keeps the same input while a list item is edited', () => {
		renderEditor({ type: 'list', items: ['a'] })
		const input = screen.getByDisplayValue('a')

		fireEvent.change(input, { target: { value: 'ab' } })

		expect(screen.getByDisplayValue('ab')).toBe(input)
	})
})
