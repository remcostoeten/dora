import { create } from 'zustand'
import type { Connection } from '@studio/features/connections/types'

type DeleteConnectionRequest = {
	open: boolean
	connectionId: string
	connectionName: string
}

export const useDeleteConnectionRequest = create<DeleteConnectionRequest>()(() => ({
	open: false,
	connectionId: '',
	connectionName: ''
}))

export function requestConnectionDelete(connection: Connection): void {
	useDeleteConnectionRequest.setState({
		open: true,
		connectionId: connection.id,
		connectionName: connection.name
	})
}

export function closeConnectionDeleteRequest(): void {
	useDeleteConnectionRequest.setState({ open: false })
}
