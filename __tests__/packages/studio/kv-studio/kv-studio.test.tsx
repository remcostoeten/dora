import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { KvStudio } from '@studio/features/kv-studio/kv-studio'
import type { KvAdapter, KvValue } from '@studio/features/kv-studio/types'

const VALUES: Record<string, KvValue> = {
	alpha: { type: 'string', value: 'alpha value' },
	gamma: { type: 'string', value: 'gamma value' }
}

function createAdapter(overrides: Partial<KvAdapter> = {}): KvAdapter {
	return {
		scan: async () => ({
			cursor: '0',
			keys: ['alpha', 'beta', 'gamma'].map((name) => ({ name, type: 'string', ttlMs: null }))
		}),
		getValue: async (key) => {
			if (!VALUES[key]) throw new Error('key does not exist')
			return VALUES[key]
		},
		setValue: async () => {},
		setTtl: async () => {},
		deleteKey: async () => {},
		execute: async (command) => ({ command, value: null }),
		...overrides
	}
}

describe('KvStudio key selection', () => {
	it('offers no value to save when the selected key fails to load', async () => {
		render(<KvStudio adapter={createAdapter()} />)

		fireEvent.click(await screen.findByTitle('alpha'))
		expect(await screen.findByLabelText('String value')).toHaveValue('alpha value')
		fireEvent.click(screen.getByTitle('beta'))

		expect(await screen.findByText('key does not exist')).toBeInTheDocument()
		expect(screen.queryByLabelText('String value')).not.toBeInTheDocument()
		expect(screen.queryByRole('button', { name: 'Save value' })).not.toBeInTheDocument()
	})

	it('keeps the newly selected value when an earlier save finishes late', async () => {
		let finishSave = () => {}
		const setValue = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					finishSave = resolve
				})
		)
		render(<KvStudio adapter={createAdapter({ setValue })} />)

		fireEvent.click(await screen.findByTitle('alpha'))
		fireEvent.click(await screen.findByRole('button', { name: 'Save value' }))
		fireEvent.click(screen.getByTitle('gamma'))
		await waitFor(() =>
			expect(screen.getByLabelText('String value')).toHaveValue('gamma value')
		)
		finishSave()

		expect(await screen.findByRole('button', { name: 'Save value' })).toBeEnabled()
		expect(screen.getByLabelText('String value')).toHaveValue('gamma value')
	})
})
