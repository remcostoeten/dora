import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { NeonConnectFlow } from './neon-connect-flow'

const { runConnectionTest } = vi.hoisted(() => ({ runConnectionTest: vi.fn() }))

vi.mock('../../connections/components/connection-dialog/run-connection-test', () => ({
	runConnectionTest
}))

vi.mock('@studio/core/data-provider', () => ({ useIsTauri: () => false }))

const URL = 'postgresql://app:pw@ep-1.eu-central-1.aws.neon.tech/shop?sslmode=require'

async function submit(text: string) {
	const onComplete = vi.fn()
	render(<NeonConnectFlow onComplete={onComplete} />)
	await userEvent.click(screen.getByLabelText('Connection string'))
	await userEvent.paste(text)
	await userEvent.keyboard('{Enter}')
	return onComplete
}

beforeEach(() => {
	runConnectionTest.mockReset().mockResolvedValue({ kind: 'ok' })
})

it('tests a pasted psql command and hands over the connection', async () => {
	const onComplete = await submit(`psql '${URL}'`)
	await waitFor(() =>
		expect(onComplete).toHaveBeenCalledWith({ name: 'shop (Neon)', type: 'postgres', url: URL })
	)
	expect(runConnectionTest).toHaveBeenCalledTimes(1)
})

it.each([
	['hello', /not a connection string/],
	['postgresql://app:pw@db.example.com/shop', /only connect to Neon/],
	[URL.replace(':pw', ''), /password is missing/]
])('explains why %s does not work', async (text, message) => {
	const onComplete = await submit(text)
	expect(await screen.findByText(message)).toBeInTheDocument()
	expect(runConnectionTest).not.toHaveBeenCalled()
	expect(onComplete).not.toHaveBeenCalled()
})

it('shows the server error and does not save', async () => {
	runConnectionTest.mockResolvedValue({
		kind: 'failed',
		message: 'password authentication failed'
	})
	const onComplete = await submit(URL)
	expect(await screen.findByText('password authentication failed')).toBeInTheDocument()
	expect(onComplete).not.toHaveBeenCalled()
})
