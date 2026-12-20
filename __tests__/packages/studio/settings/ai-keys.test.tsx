import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiKeysSection } from '@studio/features/sidebar/components/ai-keys-section'
import { commands } from '@studio/lib/bindings'

const host = vi.hoisted(() => ({ isTauri: true }))
const toast = vi.hoisted(() => vi.fn())

vi.mock('@studio/core/data-provider', () => ({ useIsTauri: () => host.isTauri }))
vi.mock('@studio/shared/ui/use-toast', () => ({ toast }))

afterEach(() => {
	host.isTauri = true
	toast.mockReset()
	vi.restoreAllMocks()
})

async function saveKey(onKeysChange: () => void) {
	vi.spyOn(commands, 'aiGetConfig').mockResolvedValue({
		status: 'error',
		error: { kind: 'x', detail: 'x' }
	})
	vi.spyOn(commands, 'aiListProviderModels').mockResolvedValue({ status: 'ok', data: [] })
	vi.spyOn(commands, 'aiKeysList').mockResolvedValue({ status: 'ok', data: [] })
	const user = userEvent.setup()
	render(<AiKeysSection activeProvider='groq' onKeysChange={onKeysChange} />)
	await user.click(await screen.findByRole('button', { name: 'Add Groq key' }))
	await user.type(screen.getByPlaceholderText('gsk_...'), 'gsk_test')
	await user.click(screen.getByRole('button', { name: 'Save' }))
}

describe('AiKeysSection', () => {
	it('says why a key could not be saved and keeps what was typed', async () => {
		vi.spyOn(commands, 'aiKeysAdd').mockResolvedValue({
			status: 'error',
			error: { kind: 'storage', detail: 'disk full' }
		})
		const onKeysChange = vi.fn()
		await saveKey(onKeysChange)
		await waitFor(() =>
			expect(toast).toHaveBeenCalledWith(
				expect.objectContaining({ description: 'disk full' })
			)
		)
		expect(screen.getByPlaceholderText('gsk_...')).toHaveValue('gsk_test')
		expect(onKeysChange).not.toHaveBeenCalled()
	})

	it('reports a saved key to the provider card', async () => {
		vi.spyOn(commands, 'aiKeysAdd').mockResolvedValue({ status: 'ok', data: 1 })
		const onKeysChange = vi.fn()
		await saveKey(onKeysChange)
		await waitFor(() => expect(onKeysChange).toHaveBeenCalledOnce())
	})

	it('cannot open the form in the web demo', () => {
		host.isTauri = false
		render(<AiKeysSection activeProvider='groq' />)
		expect(screen.getByRole('button', { name: 'Add Groq key' })).toBeDisabled()
		expect(screen.getByText(/only be saved in the desktop app/)).toBeInTheDocument()
	})
})
