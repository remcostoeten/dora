import { Download, Trash2, Upload } from 'lucide-react'
import { useCallback, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { isTauriRuntime } from '@studio/core/platform'
import { useSettings } from '@studio/core/settings'
import { useShortcutStore } from '@studio/core/shortcuts'
import { clearTableSnapshots } from '@studio/core/workspace-store'
import { useAiSelection } from '@studio/features/ai-assistant/ai-selection-store'
import { AiUsageSection } from '@studio/features/ai-assistant/ai-usage-section'
import { OllamaModelsSection } from '@studio/features/ai-assistant/ollama-models-section'
import { useAiAssistantStore } from '@studio/features/ai-assistant/store'
import { PerformanceReport } from '@studio/features/performance/performance-view'
import { AiKeysSection } from '@studio/features/sidebar/components/ai-keys-section'
import { BuildCacheSection } from '@studio/features/sidebar/components/build-cache-section'
import { StorageSection } from '@studio/features/sidebar/components/storage-section'
import { UpdateSection } from '@studio/features/updater/update-section'
import { loadFontPair } from '@studio/shared/lib/font-loader'
import { Button } from '@studio/shared/ui/button'
import {
	FoldedSettingsSection,
	SettingCard,
	SettingGroup,
	SettingRow,
	isRowVisible,
	useSettingsFilter
} from '../components/setting-primitives'
import {
	buildSettingsBackup,
	formatStorageBytes,
	measureStorageKeyBytes,
	parseSettingsBackup
} from '../settings-backup'
import { useAppearanceSettings } from '../use-appearance'
import { AiProviderScreen } from './ai-provider-screen'

const TABLE_SNAPSHOTS_KEY = 'dora.table-snapshots.v1'
const QUERY_HISTORY_KEY = 'dora-query-history'
const AI_CHATS_KEY = 'dora-ai-assistant'

function Embedded({ children, focusId }: { children: ReactNode; focusId: string }) {
	const filter = useSettingsFilter()
	if (!isRowVisible(filter, focusId)) return null
	return (
		<SettingCard className='settings-embedded'>
			<div tabIndex={-1} data-settings-focus={focusId} className='outline-none'>
				{children}
			</div>
		</SettingCard>
	)
}

function showKeys() {
	const node = document.querySelector<HTMLElement>('[data-settings-focus="ai-keys"]')
	if (!node) return
	node.scrollIntoView({ block: 'start', behavior: 'smooth' })
	node.focus({ preventScroll: true })
}

type ConfirmClearProps = {
	label: string
	disabled: boolean
	onClear: () => void
}

function ConfirmClearButton({ label, disabled, onClear }: ConfirmClearProps) {
	const [armed, setArmed] = useState(false)
	return (
		<Button
			variant={armed ? 'destructive' : 'outline'}
			size='sm'
			disabled={disabled}
			aria-label={armed ? `Confirm clear ${label}` : `Clear ${label}`}
			onClick={(event) => {
				if (!armed) {
					event.currentTarget.focus({ preventScroll: true })
					setArmed(true)
					return
				}
				setArmed(false)
				onClear()
			}}
			onBlur={() => setArmed(false)}
			onKeyDown={(event) => {
				if (event.key === 'Escape') setArmed(false)
			}}
			className='h-6 gap-1 px-2 text-[11px]'
		>
			<Trash2 className='h-3 w-3' />
			{armed ? 'Confirm clear' : 'Clear'}
		</Button>
	)
}

export function AiProvidersScreen() {
	const selection = useAiSelection()
	const [keysVersion, setKeysVersion] = useState(0)
	const handleKeysChange = useCallback(() => setKeysVersion((version) => version + 1), [])
	return (
		<>
			<AiProviderScreen onShowKeys={showKeys} keysVersion={keysVersion} />
			<SettingGroup>
				<Embedded focusId='ai-keys'>
					<AiKeysSection
						activeProvider={selection.provider}
						onKeysChange={handleKeysChange}
					/>
				</Embedded>
			</SettingGroup>
		</>
	)
}

export function AiModelsScreen() {
	return (
		<>
			<SettingGroup label='Local models'>
				<Embedded focusId='ai-local-models'>
					<OllamaModelsSection />
				</Embedded>
			</SettingGroup>
			<SettingGroup label='Usage'>
				<Embedded focusId='ai-usage'>
					<AiUsageSection />
				</Embedded>
			</SettingGroup>
		</>
	)
}

type CacheMetrics = {
	snapshots: number
	queryHistory: number
	aiChats: number
}

function readCacheMetrics(): CacheMetrics {
	return {
		snapshots: measureStorageKeyBytes(TABLE_SNAPSHOTS_KEY),
		queryHistory: measureStorageKeyBytes(QUERY_HISTORY_KEY),
		aiChats: measureStorageKeyBytes(AI_CHATS_KEY)
	}
}

export function MaintenanceScreen() {
	const { settings, updateSettings } = useSettings()
	const { settings: appearance, update: updateAppearance } = useAppearanceSettings()
	const { overrides, setOverrides } = useShortcutStore()
	const [cacheMetrics, setCacheMetrics] = useState<CacheMetrics>(readCacheMetrics)
	const [cacheStatus, setCacheStatus] = useState<string | null>(null)
	const [backupStatus, setBackupStatus] = useState<{
		tone: 'default' | 'ok' | 'error'
		message: string
	} | null>(null)
	const importInputRef = useRef<HTMLInputElement>(null)
	const desktop = isTauriRuntime()

	const refreshMetrics = useCallback(() => {
		setCacheMetrics(readCacheMetrics())
	}, [])

	function handleClearSnapshots() {
		clearTableSnapshots()
		try {
			localStorage.removeItem(TABLE_SNAPSHOTS_KEY)
		} catch {
			// Ignore storage errors
		}
		refreshMetrics()
		setCacheStatus('Cleared cached table snapshots.')
	}

	function handleClearQueryHistory() {
		try {
			localStorage.removeItem(QUERY_HISTORY_KEY)
		} catch {
			// Ignore storage errors
		}
		window.dispatchEvent(new CustomEvent('dora-query-history-cleared'))
		refreshMetrics()
		setCacheStatus('Cleared SQL query history.')
	}

	function handleClearAiChats() {
		useAiAssistantStore.getState().clearAllThreads()
		try {
			localStorage.removeItem(AI_CHATS_KEY)
		} catch {
			// Ignore storage errors
		}
		refreshMetrics()
		setCacheStatus('Cleared local AI chat threads.')
	}

	function handleExportSettings() {
		const bundle = buildSettingsBackup(settings, appearance, overrides)
		const json = JSON.stringify(bundle, null, 2)
		const blob = new Blob([json], { type: 'application/json' })
		const url = URL.createObjectURL(blob)
		const stamp = new Date().toISOString().slice(0, 10)
		const link = document.createElement('a')
		link.href = url
		link.download = `dora-settings-${stamp}.json`
		document.body.appendChild(link)
		link.click()
		link.remove()
		URL.revokeObjectURL(url)
		setBackupStatus({
			tone: 'ok',
			message: `Exported dora-settings-${stamp}.json (credentials & API keys excluded).`
		})
	}

	async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0]
		event.target.value = ''
		if (!file) return
		try {
			const text = await file.text()
			const parsed = parseSettingsBackup(text)
			if (!parsed.ok) {
				setBackupStatus({ tone: 'error', message: parsed.error })
				return
			}
			const appliedParts: string[] = []
			if (parsed.data.uiSettings) {
				updateSettings(parsed.data.uiSettings)
				appliedParts.push('preferences')
			}
			if (parsed.data.appearance) {
				updateAppearance(parsed.data.appearance)
				void loadFontPair(parsed.data.appearance.fontPair)
				appliedParts.push('appearance')
			}
			if (parsed.data.shortcuts) {
				setOverrides(parsed.data.shortcuts)
				appliedParts.push('shortcuts')
			}
			setBackupStatus({
				tone: 'ok',
				message: `Imported ${appliedParts.join(', ')} from ${file.name}.`
			})
		} catch {
			setBackupStatus({ tone: 'error', message: 'Could not read the selected file.' })
		}
	}

	const totalCacheBytes =
		cacheMetrics.snapshots + cacheMetrics.queryHistory + cacheMetrics.aiChats

	return (
		<>
			<SettingGroup label='Updates'>
				<Embedded focusId='maintenance-updates'>
					<UpdateSection />
				</Embedded>
			</SettingGroup>

			<SettingGroup label='Storage'>
				<Embedded focusId='maintenance-storage'>
					<StorageSection />
				</Embedded>
			</SettingGroup>

			<SettingGroup
				label='Local cache & history'
				help={`Using ${formatStorageBytes(totalCacheBytes)} in local browser storage.`}
			>
				<SettingCard>
					<SettingRow
						focusId='maintenance-cache-cleanup'
						label='Cached data on this device'
						help={
							cacheStatus ??
							'Clear local snapshots, SQL history, or AI threads without touching your saved connections.'
						}
						helpTone={cacheStatus ? 'ok' : 'default'}
						stacked
					>
						<div className='w-full divide-y divide-border/60 rounded-md border border-border/70 bg-background/40'>
							<div className='flex items-center justify-between gap-3 px-3 py-2'>
								<div className='min-w-0'>
									<div className='text-xs font-medium text-foreground'>
										Table snapshots
									</div>
									<div className='text-[11px] text-muted-foreground'>
										Cached last viewed pages for fast startup
									</div>
								</div>
								<div className='flex shrink-0 items-center gap-2'>
									<span className='font-mono text-[11px] tabular-nums text-muted-foreground'>
										{formatStorageBytes(cacheMetrics.snapshots)}
									</span>
									<Button
										variant='outline'
										size='sm'
										disabled={cacheMetrics.snapshots === 0}
										onClick={handleClearSnapshots}
										className='h-6 gap-1 px-2 text-[11px]'
									>
										<Trash2 className='h-3 w-3' />
										Clear
									</Button>
								</div>
							</div>

							<div className='flex items-center justify-between gap-3 px-3 py-2'>
								<div className='min-w-0'>
									<div className='text-xs font-medium text-foreground'>
										SQL query history
									</div>
									<div className='text-[11px] text-muted-foreground'>
										Previously executed queries stored per connection
									</div>
								</div>
								<div className='flex shrink-0 items-center gap-2'>
									<span className='font-mono text-[11px] tabular-nums text-muted-foreground'>
										{formatStorageBytes(cacheMetrics.queryHistory)}
									</span>
									<ConfirmClearButton
										label='SQL query history'
										disabled={cacheMetrics.queryHistory === 0}
										onClear={handleClearQueryHistory}
									/>
								</div>
							</div>

							<div className='flex items-center justify-between gap-3 px-3 py-2'>
								<div className='min-w-0'>
									<div className='text-xs font-medium text-foreground'>
										AI chat threads
									</div>
									<div className='text-[11px] text-muted-foreground'>
										Local assistant conversation history
									</div>
								</div>
								<div className='flex shrink-0 items-center gap-2'>
									<span className='font-mono text-[11px] tabular-nums text-muted-foreground'>
										{formatStorageBytes(cacheMetrics.aiChats)}
									</span>
									<ConfirmClearButton
										label='AI chat threads'
										disabled={cacheMetrics.aiChats === 0}
										onClear={handleClearAiChats}
									/>
								</div>
							</div>
						</div>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Settings backup'>
				<SettingCard>
					<SettingRow
						focusId='maintenance-settings-backup'
						label='Export & import settings'
						help={
							backupStatus?.message ??
							'Save or restore preferences, appearance, and shortcut overrides as JSON. API keys and database credentials are never exported.'
						}
						helpTone={backupStatus?.tone ?? 'default'}
					>
						<input
							ref={importInputRef}
							type='file'
							accept='.json,application/json'
							onChange={handleImportFile}
							className='hidden'
							aria-hidden='true'
						/>
						<Button
							variant='outline'
							size='sm'
							onClick={handleExportSettings}
							className='h-7 gap-1.5 px-2.5 text-xs'
						>
							<Download className='h-3.5 w-3.5' />
							Export JSON
						</Button>
						<Button
							variant='outline'
							size='sm'
							onClick={() => importInputRef.current?.click()}
							className='h-7 gap-1.5 px-2.5 text-xs'
						>
							<Upload className='h-3.5 w-3.5' />
							Import JSON
						</Button>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Diagnostics'>
				<FoldedSettingsSection
					focusId='maintenance-diagnostics'
					title='Performance diagnostics'
					description='Inspect backend query timings and process memory usage.'
					badge='Desktop'
				>
					{desktop ? (
						<PerformanceReport embedded />
					) : (
						<p className='text-xs text-muted-foreground'>
							Backend timings and memory diagnostics are available in the desktop app.
						</p>
					)}
				</FoldedSettingsSection>
			</SettingGroup>

			<SettingGroup>
				<Embedded focusId='maintenance-build-cache'>
					<BuildCacheSection />
				</Embedded>
			</SettingGroup>
		</>
	)
}
