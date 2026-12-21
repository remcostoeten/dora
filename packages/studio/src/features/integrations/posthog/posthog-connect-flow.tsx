import { useState } from 'react'
import { Check, ExternalLink, LogOut, PlugZap } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import { Button } from '@studio/shared/ui/button'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import { toast } from '@studio/shared/ui/notifier'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import { Spinner } from '@studio/shared/ui/spinner'
import { openProviderPage } from '../_shared/open-provider-page'
import { ProviderAlert, ProviderStepError } from '../_shared/provider-connect-layout'
import type { NewConnection, ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import { useProviderResource } from '../_shared/use-provider-resource'
import {
	disconnectPosthog,
	getPosthogConfig,
	isPosthogConnected,
	savePosthogCredentials,
	type PosthogConfig,
	type PosthogRegion
} from './posthog-api'

const API_KEYS_URL = 'https://us.posthog.com/settings/user-api-keys'

export function PosthogConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='PostHog lives in the desktop app'
				description='Encrypted API-key storage and the HogQL query proxy need the native app. Download Dora to query your PostHog project.'
			/>
		)
	}

	return <PosthogConnectFlowInner onComplete={onComplete} />
}

function buildPosthogConnection(region: PosthogRegion, projectId: string): NewConnection {
	return {
		name: `PostHog · ${projectId}`,
		type: 'posthog',
		url: `posthog://${region}/${projectId}`,
		status: 'idle'
	}
}

function PosthogConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const {
		value: config,
		isLoading: isLoadingConfig,
		error: configError,
		refresh: refreshConfig
	} = useProviderResource<PosthogConfig | null>(getPosthogConfig, null)
	const [typedRegion, setTypedRegion] = useState<PosthogRegion | null>(null)
	const [typedProjectId, setTypedProjectId] = useState<string | null>(null)
	const region = typedRegion ?? config?.region ?? 'us'
	const projectId = typedProjectId ?? config?.projectId ?? ''

	const auth = useProviderAuth({
		checkConnected: isPosthogConnected,
		saveToken: async (apiKey) => {
			await savePosthogCredentials(apiKey, region, projectId)
			setTypedRegion(region)
			setTypedProjectId(projectId)
			toast.success('PostHog connected')
		},
		removeCredentials: disconnectPosthog
	})
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: `${region}/${projectId}`,
		onComplete,
		onError: auth.setError
	})

	async function handleDisconnect() {
		cancelBuild()
		await auth.disconnect()
	}

	function handleCreateConnection() {
		void build(async () => buildPosthogConnection(region, projectId))
	}

	if (!auth.isConnected) {
		return (
			<div className='flex flex-col gap-4 border border-border/60 bg-card/35 p-4 shadow-sm'>
				<div className='flex flex-col gap-1'>
					<h3 className='text-sm font-medium'>Connect PostHog</h3>
					<p className='text-xs text-muted-foreground'>
						Browse your product analytics read-only with HogQL. Paste a personal API key
						with query access.
					</p>
				</div>

				{auth.error ? <ProviderAlert>{auth.error}</ProviderAlert> : null}

				<div className='flex flex-col gap-2'>
					<Label htmlFor='posthog-api-key'>Personal API key</Label>
					<Input
						id='posthog-api-key'
						type='password'
						placeholder='phx_...'
						value={auth.token}
						disabled={auth.isSubmittingToken}
						onChange={(event) => auth.setToken(event.target.value)}
						autoComplete='off'
					/>
					<Button
						type='button'
						variant='quiet'
						size='inline'
						className='w-fit'
						onClick={() => void openProviderPage('PostHog', API_KEYS_URL)}
					>
						<ExternalLink />
						Create an API key
					</Button>
				</div>

				<div className='flex gap-2'>
					<div className='flex flex-col gap-2'>
						<Label htmlFor='posthog-region'>Region</Label>
						<Select
							value={region}
							disabled={auth.isSubmittingToken}
							onValueChange={(value) => setTypedRegion(value as PosthogRegion)}
						>
							<SelectTrigger id='posthog-region' className='w-28'>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value='us'>US Cloud</SelectItem>
								<SelectItem value='eu'>EU Cloud</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className='flex flex-1 flex-col gap-2'>
						<Label htmlFor='posthog-project-id'>Project ID</Label>
						<Input
							id='posthog-project-id'
							placeholder='e.g. 497538'
							value={projectId}
							disabled={auth.isSubmittingToken}
							onChange={(event) => setTypedProjectId(event.target.value)}
						/>
					</div>
				</div>

				<Button
					onClick={() => void auth.submitToken()}
					disabled={auth.isSubmittingToken || !auth.token.trim() || !projectId.trim()}
				>
					{auth.isSubmittingToken ? (
						<Spinner className='size-4' />
					) : (
						<PlugZap className='size-4' />
					)}
					Connect
				</Button>
			</div>
		)
	}

	return (
		<div className='flex flex-col gap-4 border border-border/60 bg-card/35 p-4 shadow-sm'>
			<div className='flex items-center justify-between'>
				<div className='flex flex-col'>
					<h3 className='flex items-center gap-1.5 text-sm font-medium'>
						<Check className='size-3.5 shrink-0 text-success-text' />
						{projectId ? `PostHog · project ${projectId}` : 'PostHog'}
					</h3>
					<p className='text-xs text-muted-foreground'>
						{region === 'us' ? 'US Cloud' : 'EU Cloud'} · HogQL · read-only
					</p>
				</div>
				<Button variant='ghost' size='sm' onClick={() => void handleDisconnect()}>
					<LogOut className='size-4' />
					Disconnect
				</Button>
			</div>

			{auth.error ? <ProviderAlert>{auth.error}</ProviderAlert> : null}
			{configError && !projectId ? (
				<ProviderStepError message={configError} onRetry={refreshConfig} />
			) : null}

			<p className='text-xs text-muted-foreground'>
				Creates a read-only connection. Browse events, persons, sessions, and groups, and
				query them with HogQL in the SQL console.
			</p>

			<Button
				onClick={handleCreateConnection}
				disabled={isBuilding || isLoadingConfig || !projectId.trim()}
				className='w-fit'
			>
				Create connection
			</Button>
		</div>
	)
}
