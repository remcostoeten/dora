import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { DataProvider } from '@studio/core/data-provider'
import { AiAssistantPanel } from '@studio/features/ai-assistant/ai-assistant-panel'
import { useAiAssistantStore } from '@studio/features/ai-assistant/store'

function renderPanel() {
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<DataProvider forceMock>
				<AiAssistantPanel activeConnectionId={null} />
			</DataProvider>
		</QueryClientProvider>
	)
}

async function findMessageBox() {
	const box = await screen.findByRole('textbox', { name: 'Message the AI assistant' })
	await waitFor(() => {
		expect(box).toBeEnabled()
	})
	return box
}

// The demo answer keeps streaming after the panel closes and needs the window of this test file.
async function waitForAnswer() {
	await waitFor(
		() => {
			const messages = Object.values(useAiAssistantStore.getState().threads).flat()
			expect(messages).toHaveLength(2)
			expect(messages.some((message) => message.streaming)).toBe(false)
		},
		{ timeout: 4000 }
	)
}

describe('AI assistant draft', () => {
	beforeEach(() => {
		useAiAssistantStore.setState({ open: true, draft: '', threads: {} })
	})

	it('survives closing the panel without reaching localStorage', async () => {
		const user = userEvent.setup()
		const first = renderPanel()
		await user.type(await findMessageBox(), 'unsent question')
		first.unmount()

		renderPanel()

		expect(await findMessageBox()).toHaveValue('unsent question')
		expect(localStorage.getItem('dora-ai-assistant')).not.toContain('unsent question')
	})

	it('is gone after sending', async () => {
		const user = userEvent.setup()
		const first = renderPanel()
		await user.type(await findMessageBox(), 'sent question{Enter}')
		first.unmount()

		renderPanel()

		expect(await findMessageBox()).toHaveValue('')
		await waitForAnswer()
	})
})
