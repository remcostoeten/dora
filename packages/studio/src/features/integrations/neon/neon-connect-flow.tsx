import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
	Building2,
	Check,
	Copy,
	Database,
	ExternalLink,
	GitBranch,
	LogOut,
	PlugZap,
	RefreshCw,
	Search,
	User
} from 'lucide-react'
import { Spinner } from '@studio/shared/ui/spinner'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { NeonAccount, NeonProject } from '@studio/lib/bindings'
import { Button } from '@studio/shared/ui/button'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import { toast } from '@studio/shared/ui/notifier'
import { cn } from '@studio/shared/utils/cn'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import type { Connection } from '../../connections/types'
import {
	createNeonConnectionUri,
	disconnectNeon,
	getNeonAccount,
	isNeonConnected,
	saveNeonToken
} from './neon-api'
import { useNeonOrganizations } from './use-neon-organizations'
import { useNeonProjects } from './use-neon-projects'
import { useNeonBranches } from './use-neon-branches'
import { useNeonBranchResources } from './use-neon-branch-resources'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import { EmptyState } from '@studio/shared/ui/empty-state'
import {
	ProjectIllustration,
	SearchIllustration
} from '@studio/shared/ui/empty-state-illustrations'

type Props = {
	onComplete: (connection: Omit<Connection, 'id' | 'createdAt'>) => void | Promise<void>
}

const TOKENS_URL = 'https://console.neon.tech/app/settings/api-keys'

function StepErrorAlert({
	message,
	onRetry,
	retryLabel = 'Retry'
}: {
	message: string
	onRetry: () => void
	retryLabel?: string
}) {
	return (
		<div
			role='alert'
			className='flex items-start justify-between gap-3 border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300'
		>
			<p className='min-w-0 flex-1 break-words'>{message}</p>
			<Button
				type='button'
				variant='outline'
				size='sm'
				onClick={onRetry}
				className='h-6 shrink-0 border-red-500/35 px-2 text-xs text-red-700 hover:bg-red-500/15 dark:text-red-200'
			>
				{retryLabel}
			</Button>
		</div>
	)
}

function StepEmpty({ message, onRetry }: { message: string; onRetry: () => void }) {
	return (
		<div className='flex items-center justify-between gap-3 text-xs text-muted-foreground'>
			<p>{message}</p>
			<Button
				type='button'
				variant='outline'
				size='sm'
				onClick={onRetry}
				className='h-7 shrink-0 border-border/70 px-2 text-xs'
			>
				Retry
			</Button>
		</div>
	)
}

export function NeonConnectFlow({ onComplete }: Props) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='Neon lives in the desktop app'
				description='Encrypted key storage and database discovery need the native app. Download Dora to connect your Neon databases.'
			/>
		)
	}

	return <NeonConnectFlowInner onComplete={onComplete} />
}

function NeonConnectFlowInner({ onComplete }: Props) {
	const [isConnected, setIsConnected] = useState(false)
	const [account, setAccount] = useState<NeonAccount | null>(null)
	const [tokenInput, setTokenInput] = useState('')
	const [isAuthorizing, setIsAuthorizing] = useState(false)
	const [authError, setAuthError] = useState<string | null>(null)

	const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null)
	const [query, setQuery] = useState('')
	const [selectedProject, setSelectedProject] = useState<NeonProject | null>(null)
	const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null)
	const [selectedDatabaseName, setSelectedDatabaseName] = useState<string | null>(null)
	const [selectedRoleName, setSelectedRoleName] = useState<string | null>(null)
	const [pooled, setPooled] = useState(true)

	const [isBuilding, setIsBuilding] = useState(false)
	const [tokenUrlCopied, setTokenUrlCopied] = useState(false)
	const tokenUrlCopyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const validationRef = useRef({ pending: false })
	const buildRequestIdRef = useRef(0)

	const {
		organizations,
		requiresOrgId,
		isLoading: organizationsLoading,
		hasLoaded: organizationsLoaded,
		error: organizationsError,
		refresh: refreshOrganizations,
		reset: resetOrganizations
	} = useNeonOrganizations(isConnected)

	const shouldLoadProjects =
		isConnected &&
		organizationsLoaded &&
		!organizationsError &&
		(!requiresOrgId || selectedOrgId !== null)

	const {
		projects,
		unavailableProjectIds,
		isLoading: projectsLoading,
		error: projectsError,
		refresh: refreshProjects,
		reset: resetProjects
	} = useNeonProjects(shouldLoadProjects, selectedOrgId)

	const {
		branches,
		isLoading: branchesLoading,
		error: branchesError,
		refresh: refreshBranches
	} = useNeonBranches(selectedProject?.id ?? null)

	const activeBranchId = !branchesLoading && !branchesError ? selectedBranchId : null
	const {
		databases,
		isLoadingDatabases,
		databasesError,
		refreshDatabases,
		roles,
		isLoadingRoles,
		rolesError,
		refreshRoles
	} = useNeonBranchResources(selectedProject?.id ?? null, activeBranchId)

	// Hydrate from a key stored in a previous session so a returning user lands
	// straight on the picker.
	useEffect(function hydrateConnectionState() {
		let cancelled = false
		const initialValidation = validationRef.current
		void isNeonConnected()
			.then(function (connected) {
				if (!cancelled && validationRef.current === initialValidation)
					setIsConnected(connected)
			})
			.catch(function () {
				if (!cancelled && validationRef.current === initialValidation) setIsConnected(false)
			})
		return function () {
			cancelled = true
		}
	}, [])

	useLayoutEffect(function clearPendingStateOnUnmount() {
		return function () {
			validationRef.current = { pending: false }
			buildRequestIdRef.current += 1
			if (tokenUrlCopyTimeoutRef.current) {
				clearTimeout(tokenUrlCopyTimeoutRef.current)
			}
		}
	}, [])

	// Resolve which account the stored key belongs to, so the user can confirm
	// they're connected as the right one before picking a database.
	useEffect(
		function loadAccount() {
			if (!isConnected) {
				setAccount(null)
				return
			}
			let cancelled = false
			void getNeonAccount()
				.then(function (resolved) {
					if (!cancelled) setAccount(resolved)
				})
				.catch(function () {
					if (!cancelled) setAccount(null)
				})
			return function () {
				cancelled = true
			}
		},
		[isConnected]
	)

	// Preselect the first organization once loaded, keeping any explicit choice
	// that still exists.
	useEffect(
		function preselectOrganization() {
			if (organizations.length === 0) {
				setSelectedOrgId(null)
				return
			}
			setSelectedOrgId(function (previous) {
				if (previous && organizations.some((org) => org.id === previous)) {
					return previous
				}
				return organizations[0]?.id ?? null
			})
		},
		[organizations]
	)

	// Clear downstream selection if the chosen project is no longer in the
	// current organization's project list.
	useEffect(
		function syncSelectedProject() {
			setSelectedProject(function (previous) {
				if (!previous) return null
				const match = projects.find((project) => project.id === previous.id)
				if (!match) return null
				if (
					match.id === previous.id &&
					match.name === previous.name &&
					match.regionId === previous.regionId
				) {
					return previous
				}
				return match
			})
		},
		[projects]
	)

	// Once a project is picked and its branches load, preselect the primary
	// branch, keeping any valid choice already made for this project.
	useEffect(
		function preselectBranch() {
			if (!selectedProject || branches.length === 0) {
				setSelectedBranchId(null)
				return
			}
			setSelectedBranchId(function (previous) {
				if (previous && branches.some((branch) => branch.id === previous)) {
					return previous
				}
				const preferred = branches.find((branch) => branch.isDefault) ?? branches[0]
				return preferred?.id ?? null
			})
		},
		[selectedProject, branches]
	)

	// Preselect a database on the chosen branch (`neondb` if present, otherwise first).
	useEffect(
		function preselectDatabase() {
			if (!activeBranchId || databases.length === 0) {
				setSelectedDatabaseName(null)
				return
			}
			setSelectedDatabaseName(function (previous) {
				if (previous && databases.some((db) => db.name === previous)) {
					return previous
				}
				const preferred = databases.find((db) => db.name === 'neondb') ?? databases[0]
				return preferred?.name ?? null
			})
		},
		[activeBranchId, databases]
	)

	const selectedDatabase = useMemo(
		function resolveSelectedDatabase() {
			if (!selectedDatabaseName) return null
			return databases.find((db) => db.name === selectedDatabaseName) ?? null
		},
		[databases, selectedDatabaseName]
	)

	// Preselect the database owner role if available on this branch, otherwise
	// fall back to the first non-protected role or the first listed role.
	// Wait until the databases are known so a fast roles response cannot
	// lock in an arbitrary role before the selected database's owner is known.
	useEffect(
		function preselectRole() {
			if (!activeBranchId || roles.length === 0) {
				setSelectedRoleName(null)
				return
			}
			if (isLoadingDatabases || databases.length === 0) return
			const effectiveDatabase =
				selectedDatabase ?? databases.find((db) => db.name === 'neondb') ?? databases[0]
			setSelectedRoleName(function (previous) {
				if (previous && roles.some((role) => role.name === previous)) {
					return previous
				}
				const ownerMatch = effectiveDatabase?.ownerName
					? roles.find((role) => role.name === effectiveDatabase.ownerName)
					: undefined
				const preferred = ownerMatch ?? roles.find((role) => !role.protected) ?? roles[0]
				return preferred?.name ?? null
			})
		},
		[activeBranchId, databases, isLoadingDatabases, roles, selectedDatabase]
	)

	const accountLabel = useMemo(
		function deriveAccountLabel() {
			if (!account) return null
			const label = account.email?.trim() || account.name?.trim()
			return label || null
		},
		[account]
	)

	const filteredProjects = useMemo(
		function filterProjects() {
			const normalizedQuery = query.trim().toLowerCase()
			if (!normalizedQuery) return projects
			return projects.filter(function (project) {
				return (
					project.name.toLowerCase().includes(normalizedQuery) ||
					project.id.toLowerCase().includes(normalizedQuery) ||
					project.regionId.toLowerCase().includes(normalizedQuery)
				)
			})
		},
		[projects, query]
	)

	const chosenBranch = useMemo(
		function resolveChosenBranch() {
			if (!selectedBranchId) return null
			return branches.find((branch) => branch.id === selectedBranchId) ?? null
		},
		[branches, selectedBranchId]
	)

	const chosenRole = useMemo(
		function resolveChosenRole() {
			if (!selectedRoleName) return null
			return roles.find((role) => role.name === selectedRoleName) ?? null
		},
		[roles, selectedRoleName]
	)

	useLayoutEffect(() => {
		buildRequestIdRef.current += 1
		setIsBuilding(false)
	}, [selectedProject?.id, chosenBranch?.id, selectedDatabase?.name, chosenRole?.name, pooled])

	const canCreate = Boolean(
		selectedProject &&
		chosenBranch &&
		selectedDatabase &&
		chosenRole &&
		!organizationsLoading &&
		!organizationsError &&
		!projectsLoading &&
		!projectsError &&
		!branchesLoading &&
		!branchesError &&
		!isLoadingDatabases &&
		!databasesError &&
		!isLoadingRoles &&
		!rolesError &&
		!isBuilding
	)

	async function handleConnect() {
		const token = tokenInput.trim()
		if (!token || validationRef.current.pending) return
		const request = { pending: true }
		validationRef.current = request
		setIsAuthorizing(true)
		setAuthError(null)
		try {
			const saved = await saveNeonToken(token)
			if (validationRef.current !== request || !saved) return
			setTokenInput('')
			setIsConnected(true)
		} catch (error) {
			if (validationRef.current === request) setAuthError(formatBackendError(error))
		} finally {
			if (validationRef.current === request) {
				request.pending = false
				setIsAuthorizing(false)
			}
		}
	}

	async function handleDisconnect() {
		validationRef.current = { pending: false }
		setIsAuthorizing(false)
		buildRequestIdRef.current += 1
		setIsBuilding(false)
		try {
			await disconnectNeon()
			setIsConnected(false)
			setSelectedOrgId(null)
			setSelectedProject(null)
			setSelectedBranchId(null)
			setSelectedDatabaseName(null)
			setSelectedRoleName(null)
			setPooled(true)
			setQuery('')
			setTokenInput('')
			setAuthError(null)
			resetOrganizations()
			resetProjects()
			toast('Neon disconnected', {
				description: 'Stored Neon credentials were removed.'
			})
		} catch (error) {
			setAuthError(formatBackendError(error))
		}
	}

	async function handleGenerateToken() {
		try {
			await openUrl(TOKENS_URL)
		} catch (error) {
			toast.error('Could not open Neon', {
				description: 'Use Copy URL here and open it in your browser.'
			})
			console.error('Failed to open Neon API keys page:', error)
		}
	}

	async function handleCopyTokenUrl() {
		try {
			await navigator.clipboard.writeText(TOKENS_URL)
			setTokenUrlCopied(true)
			if (tokenUrlCopyTimeoutRef.current) {
				clearTimeout(tokenUrlCopyTimeoutRef.current)
			}
			tokenUrlCopyTimeoutRef.current = setTimeout(function resetCopiedState() {
				setTokenUrlCopied(false)
			}, 1600)
		} catch (error) {
			toast.error('Could not copy URL', {
				description: TOKENS_URL
			})
			console.error('Failed to copy Neon API keys URL:', error)
		}
	}

	function handleSelectOrganization(orgId: string) {
		if (orgId === selectedOrgId) return
		buildRequestIdRef.current += 1
		setIsBuilding(false)
		setSelectedOrgId(orgId)
		setSelectedProject(null)
		setSelectedBranchId(null)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setQuery('')
		setAuthError(null)
	}

	function handleSelectProject(project: NeonProject) {
		if (project.id === selectedProject?.id) return
		buildRequestIdRef.current += 1
		setIsBuilding(false)
		setSelectedProject(project)
		setSelectedBranchId(null)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setAuthError(null)
	}

	function handleSelectBranch(branchId: string) {
		if (branchId === selectedBranchId) return
		buildRequestIdRef.current += 1
		setIsBuilding(false)
		setSelectedBranchId(branchId)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setAuthError(null)
	}

	function handleSelectDatabase(databaseName: string) {
		if (databaseName === selectedDatabaseName) return
		buildRequestIdRef.current += 1
		setIsBuilding(false)
		setSelectedDatabaseName(databaseName)
		const matchedDb = databases.find((db) => db.name === databaseName)
		if (matchedDb?.ownerName && roles.some((role) => role.name === matchedDb.ownerName)) {
			setSelectedRoleName(matchedDb.ownerName)
		}
		setAuthError(null)
	}

	async function handleCreateConnection() {
		if (!canCreate || !selectedProject || !chosenBranch || !selectedDatabase || !chosenRole) {
			return
		}
		const requestId = ++buildRequestIdRef.current
		setIsBuilding(true)
		setAuthError(null)
		try {
			const url = await createNeonConnectionUri({
				projectId: selectedProject.id,
				branchId: chosenBranch.id,
				databaseName: selectedDatabase.name,
				roleName: chosenRole.name,
				pooled
			})
			if (buildRequestIdRef.current !== requestId) return
			const baseName = selectedProject.name || selectedProject.id
			const branchSuffix = !chosenBranch.isDefault ? ` · ${chosenBranch.name}` : ''
			const dbSuffix = databases.length > 1 ? ` / ${selectedDatabase.name}` : ''
			const roleSuffix =
				chosenRole.name === selectedDatabase.ownerName ? '' : ` (${chosenRole.name})`
			const name = `${baseName}${branchSuffix}${dbSuffix}${roleSuffix}`
			await onComplete({
				name,
				type: 'postgres',
				url,
				poolerMode: pooled,
				status: 'idle'
			})
		} catch (error) {
			if (buildRequestIdRef.current !== requestId) return
			setAuthError(formatBackendError(error))
		} finally {
			if (buildRequestIdRef.current === requestId) {
				setIsBuilding(false)
			}
		}
	}

	const targetLabel = [
		selectedProject?.name,
		chosenBranch?.name,
		selectedDatabase?.name,
		chosenRole?.name
	]
		.filter(Boolean)
		.join(' / ')

	return (
		<div className='min-h-0 space-y-4 border border-border/60 bg-card/35 p-4 shadow-sm'>
			<div className='flex items-start justify-between gap-3'>
				<div>
					<Label className='text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground'>
						Neon
					</Label>
					{isConnected ? (
						<p className='mt-1 flex items-center gap-1.5 text-xs text-subtle-foreground'>
							<Check className='h-3.5 w-3.5 shrink-0 text-emerald-500' />
							{accountLabel ? (
								<span>
									Connected as{' '}
									<span className='font-medium text-foreground'>
										{accountLabel}
									</span>
								</span>
							) : (
								<span>Connected</span>
							)}
						</p>
					) : (
						<p className='mt-1 text-xs text-subtle-foreground'>
							Add a Neon API key to pick an organization, project, branch, database,
							and role.
						</p>
					)}
				</div>
				{isConnected ? (
					<Button
						type='button'
						variant='outline'
						onClick={handleDisconnect}
						className='gap-2 border-border/70'
						title='Remove this Neon account connection so you can connect a different one'
					>
						<LogOut className='h-3.5 w-3.5' />
						Disconnect
					</Button>
				) : null}
			</div>

			{authError ? (
				<p
					role='alert'
					className='border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300'
				>
					{authError}
				</p>
			) : null}

			{!isConnected ? (
				<div className='space-y-2'>
					<div className='flex flex-wrap items-center justify-between gap-2'>
						<Label htmlFor='neon-token' className='text-xs text-muted-foreground'>
							API key
						</Label>
						<div className='flex flex-wrap items-center justify-end gap-x-2 gap-y-1'>
							<button
								type='button'
								onClick={function () {
									void handleGenerateToken()
								}}
								className='inline-flex items-center gap-1 text-xs text-muted-foreground transition-[color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-foreground active:scale-[0.97]'
							>
								Generate one
								<ExternalLink className='h-3 w-3' />
							</button>
							<span className='h-3 w-px bg-border/70' aria-hidden />
							<button
								type='button'
								onClick={function () {
									void handleCopyTokenUrl()
								}}
								className='inline-flex items-center gap-1 text-xs text-muted-foreground transition-[color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-foreground active:scale-[0.97]'
							>
								{tokenUrlCopied ? (
									<Check className='h-3 w-3 text-emerald-500' />
								) : (
									<Copy className='h-3 w-3' />
								)}
								<span
									aria-live='polite'
									className='min-w-[8.75rem] transition-[opacity,filter] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]'
								>
									{tokenUrlCopied ? 'Copied' : "Doesn't work? Copy URL here"}
								</span>
							</button>
						</div>
					</div>
					<div className='flex gap-2'>
						<Input
							id='neon-token'
							type='password'
							value={tokenInput}
							disabled={isAuthorizing}
							onChange={function (event) {
								setTokenInput(event.target.value)
							}}
							onKeyDown={function (event) {
								if (event.key === 'Enter') {
									event.preventDefault()
									void handleConnect()
								}
							}}
							placeholder='napi_...'
							autoComplete='off'
							className='h-9 bg-background/70'
						/>
						<Button
							type='button'
							onClick={handleConnect}
							disabled={isAuthorizing || !tokenInput.trim()}
							className='shrink-0 gap-2'
						>
							{isAuthorizing ? (
								<Spinner className='h-3.5 w-3.5' />
							) : (
								<PlugZap className='h-3.5 w-3.5' />
							)}
							Connect
						</Button>
					</div>
					<p className='text-xs text-subtle-foreground'>
						The key is validated, then encrypted and stored on this device only.
					</p>
				</div>
			) : (
				<div className='min-h-0 space-y-4'>
					{/* Step 1: Organization */}
					{organizationsLoading ? (
						<div className='flex items-center gap-2 py-2 text-sm text-muted-foreground'>
							<Spinner className='h-3.5 w-3.5' />
							Loading organizations
						</div>
					) : organizationsError ? (
						<StepErrorAlert
							message={organizationsError}
							onRetry={function () {
								void refreshOrganizations()
							}}
						/>
					) : organizationsLoaded && requiresOrgId && organizations.length === 0 ? (
						<StepErrorAlert
							message='No organizations found. Create or join one in the Neon Console, then retry.'
							onRetry={() => void refreshOrganizations()}
						/>
					) : organizations.length > 0 ? (
						<div className='space-y-1.5'>
							<div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
								<Building2 className='h-3.5 w-3.5' />
								<span>Organization</span>
							</div>
							<div className='flex flex-wrap gap-2'>
								{organizations.map(function (org) {
									const isActive = org.id === selectedOrgId
									return (
										<button
											key={org.id}
											type='button'
											aria-pressed={isActive}
											onClick={function () {
												handleSelectOrganization(org.id)
											}}
											className={cn(
												'inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs transition-colors focus-visible:bg-focus active:bg-focus-strong',
												isActive
													? 'border-emerald-500/45 bg-emerald-500/10 text-foreground'
													: 'border-border/60 bg-background/45 text-muted-foreground hover:border-border hover:bg-card/65'
											)}
										>
											<span className='max-w-[14rem] truncate'>
												{org.name}
											</span>
										</button>
									)
								})}
							</div>
						</div>
					) : null}

					{/* Step 2: Project */}
					{shouldLoadProjects ? (
						<div className='space-y-2'>
							<div className='flex items-center gap-2'>
								<div className='relative flex-1'>
									<Search className='pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground' />
									<Input
										value={query}
										onChange={function (event) {
											setQuery(event.target.value)
										}}
										aria-label='Search Neon projects'
										placeholder='Search Neon projects'
										className='h-9 bg-background/70 pl-9'
									/>
								</div>
								<Button
									type='button'
									variant='outline'
									onClick={function () {
										void refreshProjects()
									}}
									disabled={projectsLoading}
									className='h-9 shrink-0 gap-1.5 border-border/70 px-3'
									title='Re-fetch projects from Neon'
								>
									<RefreshCw
										className={cn(
											'h-3.5 w-3.5',
											projectsLoading && 'animate-spin'
										)}
									/>
									Refresh
								</Button>
							</div>

							<div className='max-h-[min(14rem,30vh)] space-y-2 overflow-y-auto pr-1'>
								{projectsLoading ? (
									<div className='flex items-center gap-2 py-3 text-sm text-muted-foreground'>
										<Spinner className='h-3.5 w-3.5' />
										Loading projects
									</div>
								) : null}
								{projectsError ? (
									<StepErrorAlert
										message={projectsError}
										onRetry={function () {
											void refreshProjects()
										}}
									/>
								) : null}
								{!projectsLoading &&
								!projectsError &&
								unavailableProjectIds.length > 0 ? (
									<p className='text-xs text-subtle-foreground'>
										Neon timed out loading these projects. Select Refresh to try
										again.
										<span className='block break-words'>
											{unavailableProjectIds.join(', ')}
										</span>
									</p>
								) : null}
								{!projectsLoading &&
								!projectsError &&
								(projects.length > 0 || unavailableProjectIds.length === 0) &&
								filteredProjects.length === 0 ? (
									<EmptyState
										size='xs'
										headingLevel='h4'
										loop
										illustration={
											projects.length === 0 ? (
												<ProjectIllustration />
											) : (
												<SearchIllustration />
											)
										}
										title={
											projects.length === 0
												? 'No Neon projects found in this organization'
												: 'No matches'
										}
										description={
											projects.length === 0
												? 'Create one in the Neon console, then Refresh.'
												: 'Try a different search term.'
										}
									/>
								) : null}
								{filteredProjects.map(function (project) {
									const isSelected = selectedProject?.id === project.id
									return (
										<button
											key={project.id}
											type='button'
											aria-pressed={isSelected}
											onClick={function () {
												handleSelectProject(project)
											}}
											className={cn(
												'flex w-full items-center gap-3 border px-3 py-2.5 text-left transition-colors focus-visible:bg-focus active:bg-focus-strong',
												isSelected
													? 'border-emerald-500/45 bg-emerald-500/10'
													: 'border-border/60 bg-background/45 hover:border-border hover:bg-card/65'
											)}
										>
											<span className='min-w-0 flex-1'>
												<span className='block truncate text-sm font-medium text-foreground'>
													{project.name}
												</span>
												<span className='block truncate text-xs text-muted-foreground'>
													{project.regionId
														? `${project.id} · ${project.regionId}`
														: project.id}
												</span>
											</span>
											{isSelected ? (
												<Check className='h-4 w-4 text-emerald-500' />
											) : null}
										</button>
									)
								})}
							</div>
						</div>
					) : null}

					{/* Step 3: Branch (hidden for single-branch projects once loaded without error) */}
					{selectedProject &&
					(branchesError || branchesLoading || branches.length !== 1) ? (
						<div className='space-y-2'>
							<div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
								<GitBranch className='h-3.5 w-3.5' />
								<span>Branch</span>
								{branchesLoading ? <Spinner className='h-3 w-3' /> : null}
							</div>
							{branchesError ? (
								<StepErrorAlert
									message={branchesError}
									onRetry={function () {
										void refreshBranches()
									}}
								/>
							) : branchesLoading ? (
								<p className='text-xs text-muted-foreground'>Loading branches…</p>
							) : branches.length === 0 ? (
								<StepEmpty
									message='No branches found in this project.'
									onRetry={() => void refreshBranches()}
								/>
							) : (
								<div className='flex flex-wrap gap-2'>
									{branches.map(function (branch) {
										const isActive = branch.id === selectedBranchId
										return (
											<button
												key={branch.id}
												type='button'
												aria-pressed={isActive}
												onClick={function () {
													handleSelectBranch(branch.id)
												}}
												className={cn(
													'inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs transition-colors focus-visible:bg-focus active:bg-focus-strong',
													isActive
														? 'border-emerald-500/45 bg-emerald-500/10 text-foreground'
														: 'border-border/60 bg-background/45 text-muted-foreground hover:border-border hover:bg-card/65'
												)}
											>
												<span className='max-w-[12rem] truncate'>
													{branch.name}
												</span>
												{branch.isDefault ? (
													<span className='text-[0.65rem] uppercase tracking-wide text-subtle-foreground'>
														primary
													</span>
												) : null}
											</button>
										)
									})}
								</div>
							)}
						</div>
					) : null}

					{/* Step 4: Database & Role (scoped to chosen branch) */}
					{selectedProject && activeBranchId ? (
						<div className='space-y-3'>
							<div className='space-y-2'>
								<div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
									<Database className='h-3.5 w-3.5' />
									<span>Database</span>
									{isLoadingDatabases ? <Spinner className='h-3 w-3' /> : null}
								</div>
								{databasesError ? (
									<StepErrorAlert
										message={databasesError}
										onRetry={function () {
											void refreshDatabases()
										}}
									/>
								) : isLoadingDatabases ? (
									<p className='text-xs text-muted-foreground'>
										Loading databases…
									</p>
								) : databases.length === 0 ? (
									<StepEmpty
										message='No databases found on this branch.'
										onRetry={() => void refreshDatabases()}
									/>
								) : (
									<div className='flex flex-wrap gap-2'>
										{databases.map(function (db) {
											const isActive = db.name === selectedDatabaseName
											return (
												<button
													key={db.name}
													type='button'
													aria-pressed={isActive}
													onClick={function () {
														handleSelectDatabase(db.name)
													}}
													className={cn(
														'inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs transition-colors focus-visible:bg-focus active:bg-focus-strong',
														isActive
															? 'border-emerald-500/45 bg-emerald-500/10 text-foreground'
															: 'border-border/60 bg-background/45 text-muted-foreground hover:border-border hover:bg-card/65'
													)}
												>
													<span className='max-w-[14rem] truncate'>
														{db.name}
													</span>
												</button>
											)
										})}
									</div>
								)}
							</div>

							<div className='space-y-2'>
								<div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
									<User className='h-3.5 w-3.5' />
									<span>Role</span>
									{isLoadingRoles ? <Spinner className='h-3 w-3' /> : null}
								</div>
								{rolesError ? (
									<StepErrorAlert
										message={rolesError}
										onRetry={function () {
											void refreshRoles()
										}}
									/>
								) : isLoadingRoles ? (
									<p className='text-xs text-muted-foreground'>Loading roles…</p>
								) : roles.length === 0 ? (
									<StepEmpty
										message='No roles with a password found on this branch.'
										onRetry={() => void refreshRoles()}
									/>
								) : (
									<div className='flex flex-wrap gap-2'>
										{roles.map(function (role) {
											const isActive = role.name === selectedRoleName
											const isOwner =
												selectedDatabase?.ownerName === role.name
											return (
												<button
													key={role.name}
													disabled={isBuilding}
													type='button'
													aria-pressed={isActive}
													onClick={function () {
														setSelectedRoleName(role.name)
														setAuthError(null)
													}}
													className={cn(
														'inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs transition-colors focus-visible:bg-focus active:bg-focus-strong',
														isActive
															? 'border-emerald-500/45 bg-emerald-500/10 text-foreground'
															: 'border-border/60 bg-background/45 text-muted-foreground hover:border-border hover:bg-card/65'
													)}
												>
													<span className='max-w-[14rem] truncate'>
														{role.name}
													</span>
													{isOwner ? (
														<span className='text-[0.65rem] uppercase tracking-wide text-subtle-foreground'>
															owner
														</span>
													) : null}
												</button>
											)
										})}
									</div>
								)}
							</div>

							{/* Step 5: Pooled vs Direct */}
							<div className='space-y-2'>
								<div className='text-xs text-muted-foreground'>Connection mode</div>
								<div className='grid grid-cols-2 gap-2'>
									<button
										type='button'
										disabled={isBuilding}
										aria-pressed={pooled}
										onClick={function () {
											setPooled(true)
										}}
										className={cn(
											'border px-3 py-2 text-left transition-colors focus-visible:bg-focus active:bg-focus-strong',
											pooled
												? 'border-emerald-500/45 bg-emerald-500/10 text-foreground'
												: 'border-border/60 bg-background/45 text-muted-foreground hover:border-border hover:bg-card/65'
										)}
									>
										<span className='block text-xs font-medium'>Pooled</span>
										<span className='block text-[0.7rem] text-muted-foreground'>
											PgBouncer (-pooler), best for serverless
										</span>
									</button>
									<button
										type='button'
										disabled={isBuilding}
										aria-pressed={!pooled}
										onClick={function () {
											setPooled(false)
										}}
										className={cn(
											'border px-3 py-2 text-left transition-colors focus-visible:bg-focus active:bg-focus-strong',
											!pooled
												? 'border-emerald-500/45 bg-emerald-500/10 text-foreground'
												: 'border-border/60 bg-background/45 text-muted-foreground hover:border-border hover:bg-card/65'
										)}
									>
										<span className='block text-xs font-medium'>Direct</span>
										<span className='block text-[0.7rem] text-muted-foreground'>
											Non-pooled host for sessions & migrations
										</span>
									</button>
								</div>
							</div>
						</div>
					) : null}

					{selectedProject ? (
						<div
							data-neon-action-bar
							className='sticky bottom-0 z-10 -mx-4 -mb-4 flex items-center gap-3 border-t border-border/60 bg-card/95 px-4 py-3 shadow-[0_-18px_32px_-28px_hsl(var(--foreground)/0.45)]'
						>
							<Button
								type='button'
								onClick={handleCreateConnection}
								disabled={!canCreate}
								className='shrink-0 gap-2'
							>
								{isBuilding ? (
									<Spinner className='h-3.5 w-3.5' />
								) : (
									<PlugZap className='h-3.5 w-3.5' />
								)}
								Create Neon Connection
							</Button>
							<p
								title={targetLabel}
								className='min-w-0 truncate text-xs text-muted-foreground'
							>
								{targetLabel}
							</p>
						</div>
					) : null}
				</div>
			)}
		</div>
	)
}
