import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { DataProvider } from '@studio/core/data-provider'
import { SettingsProvider } from '@studio/core/settings'
import {
	readWorkspace,
	resetWorkspaceStore,
	setActiveConnection,
	setConnections
} from '@studio/core/workspace-store'
import type { Connection } from '@studio/features/connections/types'
import { closeConnectionDeleteRequest } from '@studio/pages/workspace/delete-connection-request'
import {
	useConnectionActions,
	type ConnectionActions
} from '@studio/pages/workspace/use-connection-actions'
import { WorkspaceDialogs } from '@studio/pages/workspace/workspace-dialogs'

function connection(id: string): Connection {
	return { id, name: `Database ${id}`, type: 'sqlite', status: 'idle', createdAt: 0 }
}

async function renderDialogs() {
	const current: { actions: ConnectionActions | null } = { actions: null }
	function Harness() {
		const actions = useConnectionActions()
		current.actions = actions
		return <WorkspaceDialogs actions={actions} />
	}
	render(
		<QueryClientProvider client={new QueryClient()}>
			<SettingsProvider>
				<DataProvider forceMock>
					<Harness />
				</DataProvider>
			</SettingsProvider>
		</QueryClientProvider>
	)
	await waitFor(() => {
		expect(current.actions).not.toBeNull()
	})
	act(() => {
		setConnections([connection('a'), connection('b')])
		setActiveConnection('a')
		setActiveConnection('b')
	})
	return current
}

describe('deleting a connection', () => {
	beforeEach(() => {
		resetWorkspaceStore()
		closeConnectionDeleteRequest()
	})

	it('keeps the connection when the confirmation is cancelled', async () => {
		const user = userEvent.setup()
		const current = await renderDialogs()

		act(() => {
			void current.actions?.handleDeleteConnection('a')
		})
		expect(screen.getByRole('alertdialog', { name: 'Delete Database a?' })).toBeInTheDocument()

		await user.click(screen.getByRole('button', { name: 'Cancel' }))

		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
		expect(readWorkspace().tabs.openConnectionIds).toEqual(['a', 'b'])
	})

	it('deletes the named connection after confirmation', async () => {
		const user = userEvent.setup()
		const current = await renderDialogs()

		act(() => {
			void current.actions?.handleDeleteConnection('a')
		})
		expect(readWorkspace().tabs.openConnectionIds).toEqual(['a', 'b'])

		await user.click(screen.getByRole('button', { name: 'Delete connection' }))

		await waitFor(() => {
			expect(readWorkspace().tabs.openConnectionIds).toEqual(['b'])
		})
	})
})
