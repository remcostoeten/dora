import { useEffect, useState } from 'react'
import { PlugZap } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import type { SupabaseOrganization, SupabaseProject } from '@studio/lib/bindings'
import { Button } from '@studio/shared/ui/button'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import { toast } from '@studio/shared/ui/notifier'
import { OptionRow } from '@studio/shared/ui/option-row'
import { Spinner } from '@studio/shared/ui/spinner'
import { cn } from '@studio/shared/utils/cn'
import { filterByQuery } from '../_shared/filter-by-query'
import {
	ProviderCard,
	ProviderConnectedCard,
	ProviderCreateButton,
	ProviderList,
	ProviderListEmpty,
	ProviderModeCard,
	ProviderTokenForm,
	ProviderToolbar
} from '../_shared/provider-connect-layout'
import type { ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import { useProviderResource } from '../_shared/use-provider-resource'
import {
	buildSupabaseConnectionUrl,
	connectSupabaseWithOauth,
	disconnectSupabase,
	getSupabaseAccount,
	getSupabasePoolerHost,
	getSupabaseProjectPassword,
	isSupabaseConnected,
	saveSupabaseProjectPassword,
	saveSupabaseToken,
	type SupabaseConnectionMode
} from './supabase-api'
import { useSupabaseProjects } from './use-supabase-projects'

const TOKENS_URL = 'https://supabase.com/dashboard/account/tokens'

const HEALTHY_STATUS = 'ACTIVE_HEALTHY'

const NO_ORGANIZATIONS: SupabaseOrganization[] = []

const MODES: Array<{
	id: SupabaseConnectionMode
	label: string
	hint: string
}> = [
	{ id: 'session', label: 'Session pooler', hint: 'Recommended' },
	{ id: 'direct', label: 'Direct', hint: 'Persistent' },
	{ id: 'transaction', label: 'Transaction', hint: 'High concurrency' }
]

export function SupabaseConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='Supabase lives in the desktop app'
				description='OAuth sign-in, encrypted token storage, and project discovery need the native app. Download Dora to connect your Supabase projects.'
			/>
		)
	}

	return <SupabaseConnectFlowInner onComplete={onComplete} />
}

function describeAccount(organizations: SupabaseOrganization[]) {
	const primary = organizations[0]
	if (!primary) return null
	const name = primary.name?.trim() ? primary.name : primary.id
	return organizations.length > 1 ? `${name} +${organizations.length - 1}` : name
}

function SupabaseConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isSupabaseConnected,
		saveToken: saveSupabaseToken,
		removeCredentials: disconnectSupabase
	})
	const { isConnected, setError } = auth
	const { value: organizations } = useProviderResource(
		isConnected ? getSupabaseAccount : null,
		NO_ORGANIZATIONS
	)
	const { projects, isLoading, error, refresh } = useSupabaseProjects(isConnected)
	const [showTokenFallback, setShowTokenFallback] = useState(false)
	const [query, setQuery] = useState('')
	const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
	const [mode, setMode] = useState<SupabaseConnectionMode>('session')
	const [password, setPassword] = useState('')

	const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null
	const filteredProjects = filterByQuery(projects, query, (project) => [
		project.name,
		project.id,
		project.region
	])
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: selectedProject && selectedProject.id,
		onComplete,
		onError: setError
	})

	useEffect(
		function prefillStoredPassword() {
			if (!selectedProjectId) return
			let cancelled = false
			void getSupabaseProjectPassword(selectedProjectId)
				.then((stored) => {
					if (!cancelled && stored) setPassword((typed) => typed || stored)
				})
				.catch((caught) => {
					console.error('Failed to read the remembered Supabase password:', caught)
				})
			return () => {
				cancelled = true
			}
		},
		[selectedProjectId]
	)

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setSelectedProjectId(null)
		setQuery('')
		setPassword('')
		toast('Supabase disconnected', {
			description: 'Stored Supabase credentials were removed.'
		})
	}

	function handleSelectProject(projectId: string) {
		setError(null)
		if (projectId === selectedProjectId) return
		setSelectedProjectId(projectId)
		setPassword('')
	}

	function rememberPassword(projectId: string) {
		void saveSupabaseProjectPassword(projectId, password).catch((caught) => {
			console.error('Failed to remember the Supabase password:', caught)
		})
	}

	function handleCreateConnection(project: SupabaseProject) {
		void build(
			async () => {
				const poolerHost =
					mode === 'direct' ? undefined : await getSupabasePoolerHost(project.id)
				return {
					name: project.name || `Supabase ${project.id}`,
					type: 'postgres',
					url: buildSupabaseConnectionUrl(project, password, mode, poolerHost),
					poolerMode: mode !== 'direct',
					status: 'idle'
				}
			},
			() => rememberPassword(project.id)
		)
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='Supabase'
				description='Connect your account to pick a project without copying host details.'
				error={auth.error}
			>
				<div className='space-y-3'>
					<Button
						type='button'
						onClick={() => void auth.authorizeInBrowser(connectSupabaseWithOauth)}
						disabled={auth.isAuthorizingInBrowser}
						className='w-full gap-2'
					>
						{auth.isAuthorizingInBrowser ? (
							<Spinner className='h-3.5 w-3.5' />
						) : (
							<PlugZap className='h-3.5 w-3.5' />
						)}
						{auth.isAuthorizingInBrowser
							? 'Waiting for browser…'
							: 'Connect with Supabase'}
					</Button>
					<p className='text-xs text-subtle-foreground'>
						Opens your browser to authorize Dora. Access is encrypted and stored on this
						device only.
					</p>

					{showTokenFallback ? (
						<div className='border-t border-border/50 pt-3'>
							<ProviderTokenForm
								id='supabase-token'
								label='Personal access token'
								placeholder='sbp_...'
								hint='The token is validated, then encrypted and stored on this device only.'
								providerName='Supabase'
								tokensUrl={TOKENS_URL}
								value={auth.token}
								onChange={auth.setToken}
								onSubmit={auth.submitToken}
								isSubmitting={auth.isSubmittingToken}
							/>
						</div>
					) : (
						<Button
							type='button'
							variant='quiet'
							size='inline'
							onClick={() => setShowTokenFallback(true)}
							className='text-subtle-foreground underline-offset-2 hover:underline'
						>
							Use a personal access token instead
						</Button>
					)}
				</div>
			</ProviderCard>
		)
	}

	return (
		<ProviderConnectedCard
			title='Supabase'
			accountLabel={describeAccount(organizations)}
			disconnectHint='Remove this Supabase account connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			<div className='space-y-4'>
				<ProviderToolbar
					query={query}
					onQueryChange={setQuery}
					searchLabel='Search Supabase projects'
					onRefresh={refresh}
					refreshTitle='Re-fetch projects from Supabase'
					isLoading={isLoading}
				/>

				<ProviderList
					className='max-h-44'
					isLoading={isLoading}
					loadingLabel='Loading projects'
					error={error}
					onRetry={refresh}
				>
					{!isLoading && !error && filteredProjects.length === 0 ? (
						<ProviderListEmpty
							isFiltered={projects.length > 0}
							title='No Supabase projects found for this account'
							description='Create one in the dashboard, then Refresh.'
						/>
					) : null}
					{filteredProjects.map((project) => (
						<OptionRow
							key={project.id}
							leading={
								<span
									className={cn(
										'h-2 w-2 shrink-0 rounded-full',
										project.status === HEALTHY_STATUS
											? 'bg-success-text'
											: 'bg-warning-text'
									)}
								/>
							}
							label={project.name}
							description={`${project.id} · ${project.region}`}
							selected={project.id === selectedProjectId}
							onClick={() => handleSelectProject(project.id)}
						/>
					))}
				</ProviderList>

				{selectedProject ? (
					<div className='grid gap-3'>
						<div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
							{MODES.map((option) => (
								<ProviderModeCard
									key={option.id}
									label={option.label}
									hint={option.hint}
									selected={mode === option.id}
									disabled={isBuilding}
									onSelect={() => setMode(option.id)}
								/>
							))}
						</div>
						<div className='grid gap-2'>
							<Label
								htmlFor='supabase-password'
								className='text-xs text-muted-foreground'
							>
								Database password
							</Label>
							<Input
								id='supabase-password'
								type='password'
								value={password}
								disabled={isBuilding}
								onChange={(event) => setPassword(event.target.value)}
								className='h-9 bg-background/70'
							/>
						</div>
						<ProviderCreateButton
							label='Create Supabase Connection'
							isBuilding={isBuilding}
							disabled={!password || selectedProject.status !== HEALTHY_STATUS}
							onCreate={() => handleCreateConnection(selectedProject)}
						/>
					</div>
				) : null}
			</div>
		</ProviderConnectedCard>
	)
}
