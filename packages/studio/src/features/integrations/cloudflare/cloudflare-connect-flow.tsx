import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import type { CloudflareAccount, CloudflareD1Database } from '@studio/lib/bindings'
import { Button } from '@studio/shared/ui/button'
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
	ProviderRefreshButton,
	ProviderTokenForm,
	ProviderToolbar
} from '../_shared/provider-connect-layout'
import type { ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import { disconnectCloudflare, isCloudflareConnected, saveCloudflareToken } from './cloudflare-api'
import { useCloudflareAccounts } from './use-cloudflare-accounts'
import { useCloudflareDatabases } from './use-cloudflare-databases'

const TOKEN_PERMISSIONS = [
	{ key: 'd1', type: 'edit' },
	{ key: 'account_settings', type: 'read' }
]

const TOKENS_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify(TOKEN_PERMISSIONS))}&name=Dora`

export function CloudflareConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='Cloudflare D1 lives in the desktop app'
				description='Encrypted token storage and D1 discovery need the native app. Download Dora to connect your Cloudflare D1 databases.'
			/>
		)
	}

	return <CloudflareConnectFlowInner onComplete={onComplete} />
}

function CloudflareConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isCloudflareConnected,
		saveToken: saveCloudflareToken,
		removeCredentials: disconnectCloudflare
	})
	const { isConnected, setError } = auth
	const {
		accounts,
		isLoading: accountsLoading,
		error: accountsError,
		refresh: refreshAccounts
	} = useCloudflareAccounts(isConnected)
	const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null)
	const [query, setQuery] = useState('')
	const [selectedUuid, setSelectedUuid] = useState<string | null>(null)

	const onlyAccount = accounts.length === 1 ? accounts[0] : null
	const selectedAccount =
		accounts.find((account) => account.id === selectedAccountId) ?? onlyAccount
	const { databases, isLoading, error, refresh } = useCloudflareDatabases(
		selectedAccount?.id ?? null
	)
	const selected = databases.find((database) => database.uuid === selectedUuid) ?? null
	const filteredDatabases = filterByQuery(databases, query, (database) => [
		database.name,
		database.uuid
	])
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: selected && selected.uuid,
		onComplete,
		onError: setError
	})

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setSelectedAccountId(null)
		setSelectedUuid(null)
		setQuery('')
		toast('Cloudflare disconnected', {
			description: 'Stored Cloudflare credentials were removed.'
		})
	}

	function handleSelectAccount(accountId: string | null) {
		setSelectedAccountId(accountId)
		setSelectedUuid(null)
		setQuery('')
		setError(null)
	}

	function handleSelectDatabase(uuid: string) {
		setSelectedUuid(uuid)
		setError(null)
	}

	function handleCreateConnection(account: CloudflareAccount, database: CloudflareD1Database) {
		void build(async () => ({
			name: database.name || database.uuid,
			type: 'd1',
			url: `d1://${account.id}/${database.uuid}`,
			status: 'idle'
		}))
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='Cloudflare D1'
				description='Add an API token to pick an account, then a D1 database.'
				error={auth.error}
			>
				<ProviderTokenForm
					id='cloudflare-token'
					label='API token'
					placeholder='Cloudflare API token'
					hint={
						<>
							Use a token with the <span className='font-medium'>D1 - Edit</span> and{' '}
							<span className='font-medium'>Account Settings - Read</span>{' '}
							permissions. It is validated, then encrypted and stored on this device
							only.
						</>
					}
					providerName='Cloudflare'
					tokensUrl={TOKENS_URL}
					value={auth.token}
					onChange={auth.setToken}
					onSubmit={auth.submitToken}
					isSubmitting={auth.isSubmittingToken}
				/>
			</ProviderCard>
		)
	}

	const labelledAccount = selectedAccount ?? accounts[0]
	const accountLabel = labelledAccount?.name?.trim() || labelledAccount?.id || null

	function renderAccounts() {
		return (
			<div className='min-h-0 space-y-3'>
				<div className='flex items-center justify-between gap-2'>
					<Label className='text-xs text-muted-foreground'>Pick an account</Label>
					<ProviderRefreshButton
						onRefresh={refreshAccounts}
						isLoading={accountsLoading}
						title='Re-fetch accounts from Cloudflare'
						className='h-8'
					/>
				</div>
				<ProviderList
					isLoading={accountsLoading}
					loadingLabel='Loading accounts'
					error={accountsError}
					onRetry={refreshAccounts}
				>
					{!accountsLoading && !accountsError && accounts.length === 0 ? (
						<p className='px-1 py-3 text-xs text-muted-foreground'>
							No Cloudflare accounts visible to this token.
						</p>
					) : null}
					{accounts.map((account) => (
						<OptionRow
							key={account.id}
							label={account.name || account.id}
							description={account.id}
							onClick={() => handleSelectAccount(account.id)}
						/>
					))}
				</ProviderList>
			</div>
		)
	}

	function renderDatabases(account: CloudflareAccount) {
		return (
			<div className='min-h-0 space-y-4'>
				<ProviderToolbar
					query={query}
					onQueryChange={setQuery}
					searchLabel='Search D1 databases'
					onRefresh={refresh}
					refreshTitle='Re-fetch D1 databases from Cloudflare'
					isLoading={isLoading}
					leading={
						accounts.length > 1 ? (
							<Button
								type='button'
								variant='outline'
								onClick={() => handleSelectAccount(null)}
								className='h-9 shrink-0 gap-1.5 border-border/70 px-3'
								title='Pick a different account'
							>
								<ArrowLeft className='h-3.5 w-3.5' />
								Accounts
							</Button>
						) : null
					}
				/>

				<ProviderList
					isLoading={isLoading}
					loadingLabel='Loading databases'
					error={error}
					onRetry={refresh}
				>
					{!isLoading && !error && filteredDatabases.length === 0 ? (
						<ProviderListEmpty
							isFiltered={databases.length > 0}
							title='No D1 databases in this account'
							description='Create one in the Cloudflare dashboard, then Refresh.'
						/>
					) : null}
					{filteredDatabases.map((database) => (
						<OptionRow
							key={database.uuid}
							label={database.name}
							description={database.uuid}
							selected={database.uuid === selectedUuid}
							onClick={() => handleSelectDatabase(database.uuid)}
						/>
					))}
				</ProviderList>

				{selected ? (
					<ProviderActionBar>
						<ProviderCreateButton
							label='Create D1 Connection'
							isBuilding={isBuilding}
							onCreate={() => handleCreateConnection(account, selected)}
						/>
					</ProviderActionBar>
				) : null}
			</div>
		)
	}

	return (
		<ProviderConnectedCard
			title='Cloudflare D1'
			accountLabel={accountLabel}
			disconnectHint='Remove this Cloudflare connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			{selectedAccount ? renderDatabases(selectedAccount) : renderAccounts()}
		</ProviderConnectedCard>
	)
}
