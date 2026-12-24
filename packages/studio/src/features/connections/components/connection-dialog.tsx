import { useCallback, useEffect, useRef, useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { Dialog, DialogContent } from '@studio/shared/ui/dialog'
import { toast } from '@studio/shared/ui/notifier'
import { NEON_URL_FIELD_ID } from '@studio/features/integrations/neon/neon-url-field'
import { cn } from '@studio/shared/utils/cn'
import type { Connection, DatabaseType } from '../types'
import { classifyDroppedPaths } from '../utils/data-files'
import type { NewConnection } from './connection-dialog/connection-mapping'
import { DetailsPane } from './connection-dialog/details-pane'
import { ConnectionDialogFooter } from './connection-dialog/dialog-footer'
import { ConnectionDialogHeader, SOURCES_TOGGLE_ID } from './connection-dialog/dialog-header'
import { DialogShortcuts, isTextField } from './connection-dialog/dialog-shortcuts'
import { findConnection } from './connection-dialog/find-connection'
import { isServerEngine } from './connection-dialog/model'
import { pasteProblem } from './connection-dialog/paste-problem'
import { runConnectionTest } from './connection-dialog/run-connection-test'
import { SourceRail } from './connection-dialog/source-rail'
import { createDialogStore, type DialogDeps, type DialogStore } from './connection-dialog/store'
import { DialogStoreProvider } from './connection-dialog/store-context'

type Props = {
	open: boolean
	onOpenChange: (open: boolean) => void
	onSave: (connection: NewConnection) => void | Promise<void>
	/** Opens data files, with paths from a drop, or opens the picker when omitted. */
	onOpenDataFiles?: (paths?: string[]) => void | Promise<void>
	/** Resolve `.db` and other ambiguous database files via header probing. */
	resolveDatabaseType?: (path: string) => Promise<DatabaseType>
	droppedFilePaths?: string[] | null
	externalDropActive?: boolean
	onDroppedFilePathsHandled?: () => void
	initialValues?: Connection
}

type Session = {
	open: boolean
	connectionId: string | null
	store: DialogStore
}

const SIZES =
	'[--cd-title:57px] [--cd-foot:68px] [--cd-top:24px] [--cd-heading:21px] [--cd-pad:28px] [--cd-gap:16px] [--cd-field:36px] [--cd-options:22px] [--cd-row:47px] [--cd-item:34px] [--cd-group:17px]'

const SHORT_WINDOW_SIZES =
	'[@media(max-height:705px)]:[--cd-title:49px] [@media(max-height:705px)]:[--cd-foot:59px] [@media(max-height:705px)]:[--cd-top:18px] [@media(max-height:705px)]:[--cd-heading:15px] [@media(max-height:705px)]:[--cd-gap:12px] [@media(max-height:705px)]:[--cd-field:33px] [@media(max-height:705px)]:[--cd-options:16px] [@media(max-height:705px)]:[--cd-row:42px] [@media(max-height:705px)]:[--cd-item:31px] [@media(max-height:705px)]:[--cd-group:12px]'

function startSession(
	open: boolean,
	original: Connection | undefined,
	deps: { current: DialogDeps }
): Session {
	return {
		open,
		connectionId: original?.id ?? null,
		store: createDialogStore({ original: original ?? null, deps })
	}
}

function isRailCollapsed(): boolean {
	const toggle = document.getElementById(SOURCES_TOGGLE_ID)
	return toggle !== null && toggle.offsetWidth > 0
}

export function ConnectionDialog({
	open,
	onOpenChange,
	onSave,
	onOpenDataFiles,
	resolveDatabaseType,
	droppedFilePaths,
	externalDropActive = false,
	onDroppedFilePathsHandled,
	initialValues
}: Props) {
	const isTauri = useIsTauri()
	const deps = useRef<DialogDeps>({
		onSave,
		isTauri: () => isTauri,
		testConnection: runConnectionTest
	})

	useEffect(() => {
		deps.current = { onSave, isTauri: () => isTauri, testConnection: runConnectionTest }
	})

	const [session, setSession] = useState(() => startSession(open, initialValues, deps))
	const wantedId = initialValues?.id ?? null
	if (open && (!session.open || session.connectionId !== wantedId)) {
		setSession(startSession(true, initialValues, deps))
	} else if (!open && session.open) {
		setSession({ ...session, open: false })
	}
	const store = session.store

	const handlePaths = useCallback(
		async function handlePaths(paths: string[]) {
			const { dataFiles, databaseFiles, unsupported } = classifyDroppedPaths(paths)

			if (unsupported.length > 0) {
				toast.error('Unsupported file type', {
					description: unsupported
						.map((path) => path.split(/[\\/]/).pop() ?? path)
						.join(', ')
				})
			}
			if (dataFiles.length > 0 && databaseFiles.length > 0) {
				toast.error('Drop one kind at a time', {
					description:
						'Drop either data files (CSV, Parquet, JSON) or a database file, not both.'
				})
				return
			}
			if (dataFiles.length > 0) {
				await onOpenDataFiles?.(dataFiles)
				return
			}
			if (databaseFiles.length > 1) {
				toast.error('One database file at a time', {
					description: 'Drop a single SQLite or DuckDB file to pre-fill this connection.'
				})
				return
			}
			if (databaseFiles.length === 1) {
				const path = databaseFiles[0]
				const type = resolveDatabaseType
					? await resolveDatabaseType(path)
					: path.toLowerCase().endsWith('.duckdb')
						? 'duckdb'
						: 'sqlite'
				store.getState().applyDatabaseFile(type === 'duckdb' ? 'duckdb' : 'sqlite', path)
			}
		},
		[onOpenDataFiles, resolveDatabaseType, store]
	)

	useEffect(
		function consumeExternalDrop() {
			if (!open || !droppedFilePaths?.length || initialValues) return
			void handlePaths(droppedFilePaths).finally(() => onDroppedFilePathsHandled?.())
		},
		[open, droppedFilePaths, initialValues, handlePaths, onDroppedFilePathsHandled]
	)

	const [content, setContent] = useState<HTMLElement | null>(null)

	const applyText = useCallback(
		function applyText(text: string) {
			const state = store.getState()
			if (state.saving) return
			const engine = isServerEngine(state.source) ? state.source : 'postgres'
			const found = findConnection(text, engine)
			if (found && found.kind !== 'datafile' && state.applyDetection(found)) return
			state.showAlert(pasteProblem(text, found, state.original))
		},
		[store]
	)

	useEffect(
		function fillFromPaste() {
			if (!open) return

			function onPaste(event: ClipboardEvent) {
				const target = event.target
				const text = event.clipboardData?.getData('text') ?? ''
				const isCaught = target instanceof HTMLElement && target.id === 'cd-paste'
				if (target instanceof HTMLElement && target.id === NEON_URL_FIELD_ID) return
				const isSearch = target instanceof HTMLElement && target.id === 'cd-omni'

				if (!isCaught && isTextField(target)) {
					const { source } = store.getState()
					const engine = isServerEngine(source) ? source : 'postgres'
					const found = findConnection(text, engine)
					const isBlock = isSearch && text.trim().includes('\n')
					const isWanted =
						found?.kind === 'url' || (isSearch && found?.kind === 'file') || isBlock
					if (!isWanted) return
				}

				event.preventDefault()
				applyText(text)
			}

			document.addEventListener('paste', onPaste)
			return () => document.removeEventListener('paste', onPaste)
		},
		[open, store, applyText]
	)

	const handleKeyDown = useCallback(
		(event: React.KeyboardEvent) => {
			const state = store.getState()
			const mod = event.metaKey || event.ctrlKey
			if (event.key === 'Enter' && event.repeat) {
				event.preventDefault()
			} else if (
				!state.original &&
				((event.altKey && event.key === 'ArrowLeft') ||
					(event.key === '/' && !mod && !event.altKey && !isTextField(event.target)))
			) {
				event.preventDefault()
				state.focusSearch()
			}
		},
		[store]
	)

	const handleEscape = useCallback(
		(event: KeyboardEvent) => {
			const state = store.getState()
			if (state.confirmSave) {
				event.preventDefault()
				state.cancelConfirm()
			} else if (state.query !== '') {
				event.preventDefault()
				state.setQuery('')
			} else if (state.railOpen && isRailCollapsed()) {
				event.preventDefault()
				state.setRailOpen(false)
				document.getElementById(SOURCES_TOGGLE_ID)?.focus()
			}
		},
		[store]
	)

	const savingProviderStoreRef = useRef<DialogStore | null>(null)
	const handleProviderComplete = useCallback(
		async (connection: NewConnection) => {
			if (savingProviderStoreRef.current === store) return
			savingProviderStoreRef.current = store
			try {
				await onSave(connection)
			} finally {
				if (savingProviderStoreRef.current === store) savingProviderStoreRef.current = null
			}
		},
		[onSave, store]
	)

	const handleCancel = useCallback(() => onOpenChange(false), [onOpenChange])

	const dropEnabled = !initialValues && (!!onOpenDataFiles || !!resolveDatabaseType)

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				ref={setContent}
				onKeyDown={handleKeyDown}
				onEscapeKeyDown={handleEscape}
				className={cn(
					'flex h-[min(calc(var(--app-height)-3rem),668px)] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden border-border bg-popover p-0 sm:rounded-xl [&>button]:top-[calc((var(--cd-title)-24px)/2)]',
					initialValues ? 'max-w-[700px]' : 'max-w-[862px]',
					SIZES,
					SHORT_WINDOW_SIZES
				)}
			>
				<DialogStoreProvider value={store}>
					{content ? <DialogShortcuts target={content} onPasteText={applyText} /> : null}
					<DropZone
						enabled={dropEnabled}
						external={externalDropActive}
						onPaths={handlePaths}
					>
						<ConnectionDialogHeader />
						<div className='relative flex min-h-0 flex-1'>
							{initialValues ? null : (
								<SourceRail
									canOpenDataFiles={!!onOpenDataFiles}
									onPickFiles={() => void onOpenDataFiles?.()}
									onOpenDataFiles={(paths) => void onOpenDataFiles?.(paths)}
								/>
							)}
							<DetailsPane onProviderComplete={handleProviderComplete} />
						</div>
						<ConnectionDialogFooter onCancel={handleCancel} />
					</DropZone>
				</DialogStoreProvider>
			</DialogContent>
		</Dialog>
	)
}

type DropProps = {
	enabled: boolean
	external: boolean
	onPaths: (paths: string[]) => Promise<void>
	children: React.ReactNode
}

function DropZone({ enabled, external, onPaths, children }: DropProps) {
	const [dragging, setDragging] = useState(false)
	const depth = useRef(0)

	function hasFiles(event: React.DragEvent) {
		return Array.from(event.dataTransfer.types).includes('Files')
	}

	return (
		<div
			className='@container relative flex min-h-0 flex-1 flex-col'
			onDragEnter={(event) => {
				if (!enabled || !hasFiles(event)) return
				depth.current += 1
				setDragging(true)
			}}
			onDragOver={(event) => {
				if (enabled && hasFiles(event)) event.preventDefault()
			}}
			onDragLeave={(event) => {
				if (!enabled || !hasFiles(event)) return
				depth.current = Math.max(0, depth.current - 1)
				if (depth.current === 0) setDragging(false)
			}}
			onDrop={(event) => {
				depth.current = 0
				setDragging(false)
				if (!enabled || !hasFiles(event)) return
				event.preventDefault()
				event.stopPropagation()
				const paths = Array.from(event.dataTransfer.files)
					.map((file) =>
						'path' in file && typeof file.path === 'string' ? file.path : ''
					)
					.filter(Boolean)
				if (paths.length > 0) void onPaths(paths)
			}}
		>
			{children}
			{enabled && (dragging || external) ? (
				<div
					aria-hidden='true'
					className='pointer-events-none absolute inset-0 z-50 grid place-items-center border border-dashed border-foreground/35 bg-card/95'
				>
					<div className='grid justify-items-center gap-2.5 text-center'>
						<FileSpreadsheet className='h-7 w-7 text-foreground/80' strokeWidth={1.8} />
						<div className='text-base font-semibold'>Drop to detect file type</div>
						<div className='font-mono text-xs text-muted-foreground'>
							SQLite, DuckDB, CSV, Parquet or JSON
						</div>
					</div>
				</div>
			) : null}
		</div>
	)
}
