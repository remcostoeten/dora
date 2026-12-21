import { useState } from 'react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import type { VercelAccount, VercelStore } from '@studio/lib/bindings'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import { toast } from '@studio/shared/ui/notifier'
import { OptionRow } from '@studio/shared/ui/option-row'
import { filterByQuery } from '../_shared/filter-by-query'
import {
	ProviderActionBar,
	ProviderCard,
	ProviderConnectedCard,
	ProviderCreateButton,
	ProviderList,
	ProviderListEmpty,
	ProviderTokenForm,
	ProviderToolbar
} from '../_shared/provider-connect-layout'
import type { ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import { useProviderResource } from '../_shared/use-provider-resource'
import { useVercelStores } from './use-vercel-stores'
import {
	disconnectVercel,
	getVercelAccount,
	isVercelConnected,
	saveVercelToken
} from './vercel-api'

const TOKENS_URL = 'https://vercel.com/account/settings/tokens'

export function VercelConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='Vercel lives in the desktop app'
				description='Encrypted token storage and store discovery need the native app. Download Dora to connect your Vercel Postgres databases.'
			/>
		)
	}

	return <VercelConnectFlowInner onComplete={onComplete} />
}

function VercelConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isVercelConnected,
		saveToken: saveVercelToken,
		removeCredentials: disconnectVercel
	})
	const { isConnected, setError } = auth
	const { value: account } = useProviderResource<VercelAccount | null>(
		isConnected ? getVercelAccount : null,
		null
	)
	const { stores, isLoading, error, refresh } = useVercelStores(isConnected)
	const [query, setQuery] = useState('')
	const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
	const [pastedUrl, setPastedUrl] = useState('')

	const selected = stores.find((store) => store.projectId === selectedProjectId) ?? null
	const filteredStores = filterByQuery(stores, query, (store) => [
		store.projectName,
		store.projectId
	])
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: selected && selected.projectId,
		onComplete,
		onError: setError
	})

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setSelectedProjectId(null)
		setPastedUrl('')
		setQuery('')
		toast('Vercel disconnected', {
			description: 'Stored Vercel credentials were removed.'
		})
	}

	function handleSelect(store: VercelStore) {
		setSelectedProjectId(store.projectId)
		setPastedUrl('')
		setError(null)
	}

	function handleCreateConnection(store: VercelStore) {
		const url = store.connectionString || pastedUrl.trim()
		if (!url) {
			setError('Paste the POSTGRES_URL for this store to continue.')
			return
		}
		void build(async () => ({
			name: store.projectName || store.projectId,
			type: 'postgres',
			url,
			poolerMode: url.includes('pooler') || url.includes('pgbouncer=true'),
			status: 'idle'
		}))
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='Vercel Postgres'
				description='Add an access token to pick a store. Dora reads its connection string when it can.'
				error={auth.error}
			>
				<ProviderTokenForm
					id='vercel-token'
					label='Access token'
					placeholder='Vercel access token'
					hint='The token is validated, then encrypted and stored on this device only.'
					providerName='Vercel'
					tokensUrl={TOKENS_URL}
					value={auth.token}
					onChange={auth.setToken}
					onSubmit={auth.submitToken}
					isSubmitting={auth.isSubmittingToken}
				/>
			</ProviderCard>
		)
	}

	return (
		<ProviderConnectedCard
			title='Vercel Postgres'
			accountLabel={
				account?.username?.trim() || account?.email?.trim() || account?.name?.trim() || null
			}
			disconnectHint='Remove this Vercel account connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			<div className='min-h-0 space-y-4'>
				<ProviderToolbar
					query={query}
					onQueryChange={setQuery}
					searchLabel='Search Vercel projects'
					onRefresh={refresh}
					refreshTitle='Re-fetch stores from Vercel'
					isLoading={isLoading}
				/>

				<ProviderList
					isLoading={isLoading}
					loadingLabel='Loading stores'
					error={error}
					onRetry={refresh}
				>
					{!isLoading && !error && filteredStores.length === 0 ? (
						<ProviderListEmpty
							isFiltered={stores.length > 0}
							title='No Vercel projects found for this account'
							description='Add a Postgres store in the Vercel dashboard, then Refresh.'
						/>
					) : null}
					{filteredStores.map((store) => (
						<OptionRow
							key={store.projectId}
							label={store.projectName || store.projectId}
							description={
								store.connectionString
									? `Connection ready · ${store.envKey ?? 'POSTGRES_URL'}`
									: 'Paste connection string to connect'
							}
							selected={store.projectId === selectedProjectId}
							onClick={() => handleSelect(store)}
						/>
					))}
				</ProviderList>

				{selected ? (
					<ProviderActionBar data-vercel-action-bar className='space-y-3'>
						{selected.connectionString ? null : (
							<div className='space-y-1.5'>
								<Label
									htmlFor='vercel-postgres-url'
									className='text-xs text-muted-foreground'
								>
									POSTGRES_URL
								</Label>
								<Input
									id='vercel-postgres-url'
									type='password'
									value={pastedUrl}
									disabled={isBuilding}
									onChange={(event) => {
										setPastedUrl(event.target.value)
										setError(null)
									}}
									onKeyDown={(event) => {
										if (event.key !== 'Enter') return
										event.preventDefault()
										handleCreateConnection(selected)
									}}
									placeholder='postgres://...'
									autoComplete='off'
									className='h-9 bg-background/70'
								/>
								<p className='text-2xs text-subtle-foreground'>
									Vercel marks this store&apos;s connection string as sensitive,
									so it can&apos;t be read via the API. Copy POSTGRES_URL from the
									store&apos;s settings and paste it here.
								</p>
							</div>
						)}
						<ProviderCreateButton
							label='Create Vercel Connection'
							isBuilding={isBuilding}
							disabled={!selected.connectionString && !pastedUrl.trim()}
							onCreate={() => handleCreateConnection(selected)}
						/>
					</ProviderActionBar>
				) : null}
			</div>
		</ProviderConnectedCard>
	)
}
