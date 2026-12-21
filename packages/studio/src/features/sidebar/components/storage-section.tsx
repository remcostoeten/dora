import { invoke } from '@tauri-apps/api/core'
import { Database, FolderOpen, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { countStagedEdits } from '@studio/core/pending-edits'
import { useSettings } from '@studio/core/settings'
import { Button } from '@studio/shared/ui/button'
import { Input } from '@studio/shared/ui/input'
import { Spinner } from '@studio/shared/ui/spinner'
import { formatCount } from '@studio/shared/utils/format-count'
import { reopenWorkspace } from '../reopen-workspace'

type DatabaseInfo = {
	name: string
	path: string
	active: boolean
}

function StagedEditsWarning({ count }: { count: number }) {
	return (
		<div role='status' className='text-xs text-destructive-text'>
			{formatCount(count, 'staged edit')} will be lost.
		</div>
	)
}

function isTauriRuntime(): boolean {
	return (
		typeof window !== 'undefined' && ('__TAURI__' in window || '__TAURI_INTERNALS__' in window)
	)
}

async function callCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	if (!isTauriRuntime()) {
		throw new Error('Storage management is only available in the desktop app.')
	}
	return invoke<T>(cmd, args)
}

export function StorageSection() {
	const { updateSettings } = useSettings()
	const [dbs, setDbs] = useState<DatabaseInfo[]>([])
	const [activePath, setActivePath] = useState('')
	const [loading, setLoading] = useState(false)
	const [switching, setSwitching] = useState('')
	const [armedSwitch, setArmedSwitch] = useState('')
	const [stagedEditCount, setStagedEditCount] = useState(0)
	const [showAdd, setShowAdd] = useState<'register' | 'create' | null>(null)
	const [newName, setNewName] = useState('')
	const [newPath, setNewPath] = useState('')
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [resetting, setResetting] = useState(false)
	const [confirmReset, setConfirmReset] = useState(false)
	const [resetPhrase, setResetPhrase] = useState('')

	const load = useCallback(async function load() {
		setLoading(true)
		setError(null)
		if (!isTauriRuntime()) {
			// Web demo: no local database files to manage, show a representative entry.
			setDbs([{ name: 'dora-demo.db', path: '/demo/dora-demo.db', active: true }])
			setActivePath('/demo/dora-demo.db')
			setLoading(false)
			return
		}
		try {
			const [list, path] = await Promise.all([
				callCmd<DatabaseInfo[]>('list_databases'),
				callCmd<string>('get_active_storage_path')
			])
			setDbs(list)
			setActivePath(path)
		} catch (e) {
			setError(String(e))
		} finally {
			setLoading(false)
		}
	}, [])

	useEffect(
		function loadOnMount() {
			load()
		},
		[load]
	)

	async function handleSwitch(name: string) {
		if (switching) return
		const stagedEdits = countStagedEdits()
		if (stagedEdits > 0 && armedSwitch !== name) {
			setStagedEditCount(stagedEdits)
			setArmedSwitch(name)
			return
		}
		setArmedSwitch('')
		setSwitching(name)
		setError(null)
		try {
			await callCmd('switch_storage', { name })
			await reopenWorkspace({ updateSettings, reload: () => window.location.reload() })
		} catch (e) {
			setError(String(e))
			setSwitching('')
		}
	}

	async function handleSave() {
		if (!newName.trim() || !newPath.trim()) return
		setSaving(true)
		setError(null)
		try {
			const cmd = showAdd === 'create' ? 'create_database' : 'register_database'
			await callCmd(cmd, { name: newName.trim(), path: newPath.trim() })
			setNewName('')
			setNewPath('')
			setShowAdd(null)
			await load()
		} catch (e) {
			setError(String(e))
		} finally {
			setSaving(false)
		}
	}

	async function handleReset() {
		if (!confirmReset) {
			setStagedEditCount(countStagedEdits())
			setConfirmReset(true)
			setResetPhrase('')
			return
		}
		if (resetPhrase.trim() !== 'RESET') return
		setResetting(true)
		setError(null)
		try {
			await callCmd('reset_storage')
			await reopenWorkspace({ updateSettings, reload: () => window.location.reload() })
		} catch (e) {
			setError(String(e))
			setResetting(false)
		}
	}

	return (
		<div className='space-y-3'>
			{activePath && (
				<div className='space-y-1'>
					<div className='text-xs text-muted-foreground'>Active path</div>
					<div className='rounded-md bg-secondary/60 px-2.5 py-1.5 font-mono text-xs text-foreground break-all'>
						{activePath}
					</div>
				</div>
			)}

			{dbs.length > 0 && (
				<div className='space-y-1'>
					<div className='text-xs text-muted-foreground'>Databases</div>
					{dbs.map(function (db) {
						return (
							<div
								key={db.name}
								className='flex items-center gap-2 rounded-sm px-1 py-1 hover:bg-sidebar-accent/30'
							>
								<Database className='h-3 w-3 shrink-0 text-muted-foreground' />
								<div className='flex-1 min-w-0'>
									<div className='text-sm text-sidebar-foreground truncate'>
										{db.name}
									</div>
									<div className='text-xs text-muted-foreground truncate'>
										{db.path}
									</div>
									{armedSwitch === db.name && (
										<StagedEditsWarning count={stagedEditCount} />
									)}
								</div>
								{db.active ? (
									<span className='text-xs text-success-text shrink-0'>
										active
									</span>
								) : (
									<Button
										variant={armedSwitch === db.name ? 'destructive' : 'ghost'}
										size='sm'
										className='h-6 px-2 text-xs shrink-0'
										disabled={!!switching}
										onClick={(event) => {
											event.currentTarget.focus({ preventScroll: true })
											handleSwitch(db.name)
										}}
										onBlur={() => setArmedSwitch('')}
										onKeyDown={(event) => {
											if (event.key === 'Escape') setArmedSwitch('')
										}}
									>
										{switching === db.name ? (
											<Spinner className='h-3 w-3' />
										) : armedSwitch === db.name ? (
											'Confirm switch'
										) : (
											'Switch'
										)}
									</Button>
								)}
							</div>
						)
					})}
				</div>
			)}

			{loading && <div className='text-xs text-muted-foreground'>Loading…</div>}

			{error && <div className='text-xs text-destructive-text break-all'>{error}</div>}

			{showAdd && (
				<div className='space-y-2 pt-1'>
					<div className='text-xs font-medium text-sidebar-foreground'>
						{showAdd === 'create'
							? 'Create new database'
							: 'Register existing database'}
					</div>
					<Input
						className='h-7 text-xs'
						placeholder='Name (e.g. work)'
						value={newName}
						onChange={function (e) {
							setNewName(e.target.value)
						}}
					/>
					<Input
						className='h-7 text-xs font-mono'
						placeholder='Path (e.g. ~/dbs/work.db)'
						value={newPath}
						onChange={function (e) {
							setNewPath(e.target.value)
						}}
					/>
					<div className='flex gap-2'>
						<Button
							size='sm'
							className='h-7 text-xs flex-1'
							disabled={saving || !newName.trim() || !newPath.trim()}
							onClick={handleSave}
						>
							{saving ? <Spinner className='h-3 w-3' /> : 'Save'}
						</Button>
						<Button
							variant='ghost'
							size='sm'
							className='h-7 text-xs'
							onClick={function () {
								setShowAdd(null)
								setNewName('')
								setNewPath('')
								setError(null)
							}}
						>
							Cancel
						</Button>
					</div>
				</div>
			)}

			{!showAdd && (
				<div className='flex gap-2 pt-1'>
					<Button
						variant='outline'
						size='sm'
						className='h-7 text-xs flex-1'
						onClick={function () {
							setShowAdd('create')
							setError(null)
						}}
					>
						<Plus className='h-3 w-3 mr-1' />
						New
					</Button>
					<Button
						variant='outline'
						size='sm'
						className='h-7 text-xs flex-1'
						onClick={function () {
							setShowAdd('register')
							setError(null)
						}}
					>
						<FolderOpen className='h-3 w-3 mr-1' />
						Register
					</Button>
				</div>
			)}

			<div className='border-t border-border pt-2.5'>
				{!confirmReset ? (
					<Button
						variant='ghost'
						size='sm'
						className='h-7 text-xs w-full text-destructive-text hover:text-destructive-text hover:bg-destructive-soft'
						disabled={resetting}
						onClick={handleReset}
					>
						<Trash2 className='h-3 w-3 mr-1' />
						Reset database
					</Button>
				) : (
					<div className='space-y-2 rounded-md border border-destructive-border bg-destructive-soft p-2.5'>
						<div className='text-xs font-medium text-destructive-text'>
							Type <code className='font-mono font-semibold'>RESET</code> to wipe the
							active storage database.
						</div>
						{stagedEditCount > 0 && <StagedEditsWarning count={stagedEditCount} />}
						<Input
							className='h-7 font-mono text-xs'
							placeholder='RESET'
							value={resetPhrase}
							onChange={function (e) {
								setResetPhrase(e.target.value)
							}}
							autoFocus
						/>
						<div className='flex gap-2'>
							<Button
								variant='destructive'
								size='sm'
								className='h-7 text-xs flex-1'
								disabled={resetting || resetPhrase.trim() !== 'RESET'}
								onClick={handleReset}
							>
								{resetting ? (
									<Spinner className='h-3 w-3 mr-1' />
								) : (
									<Trash2 className='h-3 w-3 mr-1' />
								)}
								Confirm reset
							</Button>
							<Button
								variant='ghost'
								size='sm'
								className='h-7 text-xs'
								disabled={resetting}
								onClick={function () {
									setConfirmReset(false)
									setResetPhrase('')
								}}
							>
								Cancel
							</Button>
						</div>
					</div>
				)}
			</div>
		</div>
	)
}
