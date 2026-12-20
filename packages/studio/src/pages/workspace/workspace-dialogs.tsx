import { lazy, Suspense, useCallback, useEffect } from 'react'
import { preloadWhenIdle } from '@studio/shared/utils/preload-when-idle'
import { useIsTauri } from '@studio/core/data-provider'
import {
	setActiveNav,
	setCommandPaletteOpen,
	setConnectionDialogDroppedPaths,
	setConnectionDialogOpen,
	openTab,
	useActiveNavId,
	useConnection,
	useConnectionList,
	useActiveConnectionId,
	useActiveTab,
	useWorkspaceSelector
} from '@studio/core/workspace-store'
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle
} from '@studio/shared/ui/alert-dialog'
import {
	closeConnectionDeleteRequest,
	useDeleteConnectionRequest
} from './delete-connection-request'
import type { ConnectionActions } from './use-connection-actions'

const ConnectionDialog = lazy(function () {
	return import('@studio/features/connections/components/connection-dialog').then(function (m) {
		return { default: m.ConnectionDialog }
	})
})

const CommandPalette = lazy(function () {
	return import('@studio/features/command-palette').then(function (m) {
		return { default: m.CommandPalette }
	})
})

type Props = {
	actions: ConnectionActions
}

/**
 * These dialogs are store-driven and mounted next to the shell rather than
 * inside it, so opening one renders the dialog and nothing else — not the grid,
 * not the editor.
 */
export function WorkspaceDialogs({ actions }: Props) {
	useEffect(function preloadDialogChunks() {
		return preloadWhenIdle([
			() => import('@studio/features/connections/components/connection-dialog'),
			() => import('@studio/features/command-palette')
		])
	}, [])

	return (
		<>
			<ConnectionDialogHost actions={actions} />
			<CommandPaletteHost actions={actions} />
			<DeleteConnectionHost actions={actions} />
		</>
	)
}

function ConnectionDialogHost({ actions }: Props) {
	const isTauri = useIsTauri()
	const dialog = useWorkspaceSelector(function (state) {
		return state.uiChrome.connectionDialog
	})
	const editingConnection = useConnection(dialog.editingConnectionId ?? '')

	const handleOpenChange = useCallback(function (open: boolean) {
		setConnectionDialogOpen(open)
	}, [])

	const handleDroppedPathsHandled = useCallback(function () {
		setConnectionDialogDroppedPaths(null)
	}, [])

	const handleOpenDataFiles = useCallback(
		async function (paths?: string[]) {
			setConnectionDialogOpen(false)
			if (paths && paths.length > 0) {
				await actions.handleOpenDataFiles(paths)
				return
			}
			await actions.handlePickDataFiles()
		},
		[actions]
	)

	// The dialog (and its framer-motion dependency) is a lazy chunk; mount it the
	// first time it opens and keep it mounted so its exit animation still plays.
	if (!dialog.everOpened) return null

	return (
		<Suspense fallback={null}>
			<ConnectionDialog
				open={dialog.open}
				onOpenChange={handleOpenChange}
				onSave={actions.handleDialogSave}
				droppedFilePaths={dialog.droppedPaths}
				externalDropActive={dialog.dragActive}
				onDroppedFilePathsHandled={handleDroppedPathsHandled}
				onOpenDataFiles={isTauri ? handleOpenDataFiles : undefined}
				resolveDatabaseType={actions.resolveDatabaseType}
				initialValues={editingConnection}
			/>
		</Suspense>
	)
}

function DeleteConnectionHost({ actions }: Props) {
	const { open, connectionId, connectionName } = useDeleteConnectionRequest()

	return (
		<AlertDialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) closeConnectionDeleteRequest()
			}}
		>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle className='break-words'>
						Delete {connectionName}?
					</AlertDialogTitle>
					<AlertDialogDescription>
						This removes the saved connection and its stored password. The database
						itself is not changed. You cannot undo this.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={() => {
							void actions.handleDeleteConnection(connectionId, { isConfirmed: true })
						}}
					>
						Delete connection
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	)
}

function CommandPaletteHost({ actions }: Props) {
	const palette = useWorkspaceSelector(function (state) {
		return state.uiChrome.commandPalette
	})
	const activeNavId = useActiveNavId()
	const connections = useConnectionList()
	const activeConnectionId = useActiveConnectionId()
	const activeTab = useActiveTab()

	const handleSelectTable = useCallback(
		function (tableId: string, tableName: string) {
			if (!activeConnectionId) return
			openTab({ connectionId: activeConnectionId, tableId, tableName, label: tableName })
		},
		[activeConnectionId]
	)

	if (!palette.everOpened) return null

	const paletteNavId =
		activeNavId === 'docker' ||
		activeNavId === 'sql-console' ||
		activeNavId === 'performance' ||
		activeNavId === 'settings'
			? activeNavId
			: 'database-studio'

	return (
		<Suspense fallback={null}>
			<CommandPalette
				open={palette.open}
				onOpenChange={setCommandPaletteOpen}
				activeNavId={paletteNavId}
				onNavigate={setActiveNav}
				connections={connections}
				activeConnectionId={activeConnectionId}
				selectedTableId={activeTab?.tableId ?? ''}
				onSelectConnection={actions.handleConnectionSelect}
				onCreateConnection={actions.handleOpenNewConnection}
				onEditConnection={actions.handleEditConnection}
				onDeleteConnection={actions.handleDeleteConnection}
				onSelectTable={handleSelectTable}
			/>
		</Suspense>
	)
}
