import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Building2, Database, GitBranch, User, type LucideIcon } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import type { NeonAccount, NeonProject } from '@studio/lib/bindings'
import { Chip } from '@studio/shared/ui/chip'
import { toast } from '@studio/shared/ui/notifier'
import { OptionRow } from '@studio/shared/ui/option-row'
import { Spinner } from '@studio/shared/ui/spinner'
import { filterByQuery } from '../_shared/filter-by-query'
import {
	ProviderActionBar,
	ProviderCard,
	ProviderConnectedCard,
	ProviderCreateButton,
	ProviderList,
	ProviderListEmpty,
	ProviderLoading,
	ProviderModeCard,
	ProviderStepEmpty,
	ProviderStepError,
	ProviderTokenForm,
	ProviderToolbar
} from '../_shared/provider-connect-layout'
import type { ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import { useProviderResource } from '../_shared/use-provider-resource'
import {
	createNeonConnectionUri,
	disconnectNeon,
	getNeonAccount,
	isNeonConnected,
	saveNeonToken
} from './neon-api'
import { useNeonBranchResources } from './use-neon-branch-resources'
import { useNeonBranches } from './use-neon-branches'
import { useNeonOrganizations } from './use-neon-organizations'
import { useNeonProjects } from './use-neon-projects'

const TOKENS_URL = 'https://console.neon.tech/app/settings/api-keys'

type StepHeadingProps = {
	icon: LucideIcon
	label: string
	isLoading?: boolean
}

function StepHeading({ icon: Icon, label, isLoading = false }: StepHeadingProps) {
	return (
		<div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
			<Icon className='h-3.5 w-3.5' />
			<span>{label}</span>
			{isLoading ? <Spinner className='h-3 w-3' /> : null}
		</div>
	)
}

type ChoiceStepProps = {
	icon: LucideIcon
	label: string
	isLoading: boolean
	loadingLabel: string
	error: string | null
	isEmpty: boolean
	emptyMessage: string
	onRetry: () => Promise<void>
	children: ReactNode
}

function ChoiceStep({
	icon,
	label,
	isLoading,
	loadingLabel,
	error,
	isEmpty,
	emptyMessage,
	onRetry,
	children
}: ChoiceStepProps) {
	function renderBody() {
		if (error) return <ProviderStepError message={error} onRetry={onRetry} />
		if (isLoading) return <p className='text-xs text-muted-foreground'>{loadingLabel}</p>
		if (isEmpty) return <ProviderStepEmpty message={emptyMessage} onRetry={onRetry} />
		return <div className='flex flex-wrap gap-2'>{children}</div>
	}

	return (
		<div className='space-y-2'>
			<StepHeading icon={icon} label={label} isLoading={isLoading} />
			{renderBody()}
		</div>
	)
}

function ChipNote({ children }: { children: string }) {
	return (
		<span className='text-2xs uppercase tracking-wide text-subtle-foreground'>{children}</span>
	)
}

export function NeonConnectFlow({ onComplete }: ProviderFlowProps) {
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

function NeonConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isNeonConnected,
		saveToken: saveNeonToken,
		removeCredentials: disconnectNeon
	})
	const { isConnected, setError } = auth
	const { value: account } = useProviderResource<NeonAccount | null>(
		isConnected ? getNeonAccount : null,
		null
	)

	const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null)
	const [query, setQuery] = useState('')
	const [selectedProject, setSelectedProject] = useState<NeonProject | null>(null)
	const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null)
	const [selectedDatabaseName, setSelectedDatabaseName] = useState<string | null>(null)
	const [selectedRoleName, setSelectedRoleName] = useState<string | null>(null)
	const [pooled, setPooled] = useState(true)

	const {
		organizations,
		requiresOrgId,
		isLoading: organizationsLoading,
		hasLoaded: organizationsLoaded,
		error: organizationsError,
		refresh: refreshOrganizations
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
		refresh: refreshProjects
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

	useEffect(
		function syncSelectedProject() {
			setSelectedProject(function (previous) {
				if (!previous) return null
				const match = projects.find((project) => project.id === previous.id)
				if (!match) return null
				if (match.name === previous.name && match.regionId === previous.regionId) {
					return previous
				}
				return match
			})
		},
		[projects]
	)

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

	useEffect(
		function preselectRole() {
			if (!activeBranchId || roles.length === 0) {
				setSelectedRoleName(null)
				return
			}
			// A fast roles response must not pick a role before the database owner is known.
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

	const accountLabel = account?.email?.trim() || account?.name?.trim() || null
	const chosenBranch = branches.find((branch) => branch.id === selectedBranchId) ?? null
	const chosenRole = roles.find((role) => role.name === selectedRoleName) ?? null
	const filteredProjects = filterByQuery(projects, query, (project) => [
		project.name,
		project.id,
		project.regionId
	])

	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: JSON.stringify([
			selectedProject?.id,
			chosenBranch?.id,
			selectedDatabase?.name,
			chosenRole?.name,
			pooled
		]),
		onComplete,
		onError: setError
	})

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

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setSelectedOrgId(null)
		setSelectedProject(null)
		setSelectedBranchId(null)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setPooled(true)
		setQuery('')
		toast('Neon disconnected', {
			description: 'Stored Neon credentials were removed.'
		})
	}

	function handleSelectOrganization(orgId: string) {
		if (orgId === selectedOrgId) return
		cancelBuild()
		setSelectedOrgId(orgId)
		setSelectedProject(null)
		setSelectedBranchId(null)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setQuery('')
		setError(null)
	}

	function handleSelectProject(project: NeonProject) {
		if (project.id === selectedProject?.id) return
		cancelBuild()
		setSelectedProject(project)
		setSelectedBranchId(null)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setError(null)
	}

	function handleSelectBranch(branchId: string) {
		if (branchId === selectedBranchId) return
		cancelBuild()
		setSelectedBranchId(branchId)
		setSelectedDatabaseName(null)
		setSelectedRoleName(null)
		setError(null)
	}

	function handleSelectDatabase(databaseName: string) {
		if (databaseName === selectedDatabaseName) return
		cancelBuild()
		setSelectedDatabaseName(databaseName)
		const matchedDb = databases.find((db) => db.name === databaseName)
		if (matchedDb?.ownerName && roles.some((role) => role.name === matchedDb.ownerName)) {
			setSelectedRoleName(matchedDb.ownerName)
		}
		setError(null)
	}

	function handleSelectRole(roleName: string) {
		setSelectedRoleName(roleName)
		setError(null)
	}

	function handleCreateConnection() {
		if (!canCreate || !selectedProject || !chosenBranch || !selectedDatabase || !chosenRole) {
			return
		}
		const baseName = selectedProject.name || selectedProject.id
		const branchSuffix = chosenBranch.isDefault ? '' : ` · ${chosenBranch.name}`
		const dbSuffix = databases.length > 1 ? ` / ${selectedDatabase.name}` : ''
		const roleSuffix =
			chosenRole.name === selectedDatabase.ownerName ? '' : ` (${chosenRole.name})`
		const target = {
			projectId: selectedProject.id,
			branchId: chosenBranch.id,
			databaseName: selectedDatabase.name,
			roleName: chosenRole.name,
			pooled
		}
		void build(async () => ({
			name: `${baseName}${branchSuffix}${dbSuffix}${roleSuffix}`,
			type: 'postgres',
			url: await createNeonConnectionUri(target),
			poolerMode: pooled,
			status: 'idle'
		}))
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='Neon'
				description='Add a Neon API key to pick an organization, project, branch, database, and role.'
				error={auth.error}
			>
				<ProviderTokenForm
					id='neon-token'
					label='API key'
					placeholder='napi_...'
					hint='The key is validated, then encrypted and stored on this device only.'
					providerName='Neon'
					tokensUrl={TOKENS_URL}
					value={auth.token}
					onChange={auth.setToken}
					onSubmit={auth.submitToken}
					isSubmitting={auth.isSubmittingToken}
				/>
			</ProviderCard>
		)
	}

	const targetLabel = [
		selectedProject?.name,
		chosenBranch?.name,
		selectedDatabase?.name,
		chosenRole?.name
	]
		.filter(Boolean)
		.join(' / ')

	function renderOrganizations() {
		if (organizationsLoading) {
			return <ProviderLoading label='Loading organizations' className='py-2' />
		}
		if (organizationsError) {
			return <ProviderStepError message={organizationsError} onRetry={refreshOrganizations} />
		}
		if (organizations.length === 0) {
			return organizationsLoaded && requiresOrgId ? (
				<ProviderStepError
					message='No organizations found. Create or join one in the Neon Console, then retry.'
					onRetry={refreshOrganizations}
				/>
			) : null
		}
		return (
			<div className='space-y-1.5'>
				<StepHeading icon={Building2} label='Organization' />
				<div className='flex flex-wrap gap-2'>
					{organizations.map((org) => (
						<Chip
							key={org.id}
							selected={org.id === selectedOrgId}
							onClick={() => handleSelectOrganization(org.id)}
						>
							<span className='max-w-[14rem] truncate'>{org.name}</span>
						</Chip>
					))}
				</div>
			</div>
		)
	}

	return (
		<ProviderConnectedCard
			title='Neon'
			accountLabel={accountLabel}
			disconnectHint='Remove this Neon account connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			<div className='min-h-0 space-y-4'>
				{renderOrganizations()}

				{shouldLoadProjects ? (
					<div className='space-y-2'>
						<ProviderToolbar
							query={query}
							onQueryChange={setQuery}
							searchLabel='Search Neon projects'
							onRefresh={refreshProjects}
							refreshTitle='Re-fetch projects from Neon'
							isLoading={projectsLoading}
						/>

						<ProviderList
							className='max-h-[min(14rem,30vh)]'
							isLoading={projectsLoading}
							loadingLabel='Loading projects'
							error={projectsError}
							onRetry={refreshProjects}
						>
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
								<ProviderListEmpty
									isFiltered={projects.length > 0}
									title='No Neon projects found in this organization'
									description='Create one in the Neon console, then Refresh.'
								/>
							) : null}
							{filteredProjects.map((project) => (
								<OptionRow
									key={project.id}
									label={project.name}
									description={
										project.regionId
											? `${project.id} · ${project.regionId}`
											: project.id
									}
									selected={selectedProject?.id === project.id}
									onClick={() => handleSelectProject(project)}
								/>
							))}
						</ProviderList>
					</div>
				) : null}

				{selectedProject && (branchesError || branchesLoading || branches.length !== 1) ? (
					<ChoiceStep
						icon={GitBranch}
						label='Branch'
						isLoading={branchesLoading}
						loadingLabel='Loading branches…'
						error={branchesError}
						isEmpty={branches.length === 0}
						emptyMessage='No branches found in this project.'
						onRetry={refreshBranches}
					>
						{branches.map((branch) => (
							<Chip
								key={branch.id}
								selected={branch.id === selectedBranchId}
								onClick={() => handleSelectBranch(branch.id)}
							>
								<span className='max-w-[12rem] truncate'>{branch.name}</span>
								{branch.isDefault ? <ChipNote>primary</ChipNote> : null}
							</Chip>
						))}
					</ChoiceStep>
				) : null}

				{selectedProject && activeBranchId ? (
					<div className='space-y-3'>
						<ChoiceStep
							icon={Database}
							label='Database'
							isLoading={isLoadingDatabases}
							loadingLabel='Loading databases…'
							error={databasesError}
							isEmpty={databases.length === 0}
							emptyMessage='No databases found on this branch.'
							onRetry={refreshDatabases}
						>
							{databases.map((db) => (
								<Chip
									key={db.name}
									selected={db.name === selectedDatabaseName}
									onClick={() => handleSelectDatabase(db.name)}
								>
									<span className='max-w-[14rem] truncate'>{db.name}</span>
								</Chip>
							))}
						</ChoiceStep>

						<ChoiceStep
							icon={User}
							label='Role'
							isLoading={isLoadingRoles}
							loadingLabel='Loading roles…'
							error={rolesError}
							isEmpty={roles.length === 0}
							emptyMessage='No roles with a password found on this branch.'
							onRetry={refreshRoles}
						>
							{roles.map((role) => (
								<Chip
									key={role.name}
									selected={role.name === selectedRoleName}
									disabled={isBuilding}
									onClick={() => handleSelectRole(role.name)}
								>
									<span className='max-w-[14rem] truncate'>{role.name}</span>
									{selectedDatabase?.ownerName === role.name ? (
										<ChipNote>owner</ChipNote>
									) : null}
								</Chip>
							))}
						</ChoiceStep>

						<div className='space-y-2'>
							<div className='text-xs text-muted-foreground'>Connection mode</div>
							<div className='grid grid-cols-2 gap-2'>
								<ProviderModeCard
									size='sm'
									label='Pooled'
									hint='PgBouncer (-pooler), best for serverless'
									selected={pooled}
									disabled={isBuilding}
									onSelect={() => setPooled(true)}
								/>
								<ProviderModeCard
									size='sm'
									label='Direct'
									hint='Non-pooled host for sessions & migrations'
									selected={!pooled}
									disabled={isBuilding}
									onSelect={() => setPooled(false)}
								/>
							</div>
						</div>
					</div>
				) : null}

				{selectedProject ? (
					<ProviderActionBar data-neon-action-bar className='flex items-center gap-3'>
						<ProviderCreateButton
							label='Create Neon Connection'
							isBuilding={isBuilding}
							disabled={!canCreate}
							onCreate={handleCreateConnection}
						/>
						<p
							title={targetLabel}
							className='min-w-0 truncate text-xs text-muted-foreground'
						>
							{targetLabel}
						</p>
					</ProviderActionBar>
				) : null}
			</div>
		</ProviderConnectedCard>
	)
}
