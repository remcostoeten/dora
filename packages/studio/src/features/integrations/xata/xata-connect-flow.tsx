import { useState } from 'react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import type { XataAccount, XataDatabase } from '@studio/lib/bindings'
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
import { useXataDatabases } from './use-xata-databases'
import {
	buildXataConnectionString,
	disconnectXata,
	getXataAccount,
	isXataConnected,
	saveXataToken
} from './xata-api'

const TOKENS_URL = 'https://app.xata.io/settings'

export function XataConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='Xata lives in the desktop app'
				description='Encrypted key storage and database discovery need the native app. Download Dora to connect your Xata Postgres databases.'
			/>
		)
	}

	return <XataConnectFlowInner onComplete={onComplete} />
}

function databaseKey(database: XataDatabase) {
	return `${database.workspaceId}/${database.databaseName}`
}

function XataConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isXataConnected,
		saveToken: saveXataToken,
		removeCredentials: disconnectXata
	})
	const { isConnected, setError } = auth
	const { value: account } = useProviderResource<XataAccount | null>(
		isConnected ? getXataAccount : null,
		null
	)
	const { databases, isLoading, error, refresh } = useXataDatabases(isConnected)
	const [query, setQuery] = useState('')
	const [selectedKey, setSelectedKey] = useState<string | null>(null)

	const selected = databases.find((database) => databaseKey(database) === selectedKey) ?? null
	const filteredDatabases = filterByQuery(databases, query, (database) => [
		database.databaseName,
		database.workspaceName,
		database.region
	])
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: selected && databaseKey(selected),
		onComplete,
		onError: setError
	})

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setSelectedKey(null)
		setQuery('')
		toast('Xata disconnected', {
			description: 'Stored Xata credentials were removed.'
		})
	}

	function handleSelect(database: XataDatabase) {
		setSelectedKey(databaseKey(database))
		setError(null)
	}

	function handleCreateConnection(database: XataDatabase) {
		void build(async () => ({
			name: database.databaseName || database.workspaceName,
			type: 'postgres',
			url: await buildXataConnectionString(
				database.workspaceId,
				database.region,
				database.databaseName,
				null
			),
			ssl: true,
			status: 'idle'
		}))
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='Xata'
				description='Add an API key to pick a database. Dora mints its Postgres connection string for you.'
				error={auth.error}
			>
				<ProviderTokenForm
					id='xata-token'
					label='API key'
					placeholder='Xata API key'
					hint='The key is validated, then encrypted and stored on this device only.'
					providerName='Xata'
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
			title='Xata'
			accountLabel={account?.fullname?.trim() || account?.email?.trim() || null}
			disconnectHint='Remove this Xata account connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			<div className='min-h-0 space-y-4'>
				<ProviderToolbar
					query={query}
					onQueryChange={setQuery}
					searchLabel='Search Xata databases'
					onRefresh={refresh}
					refreshTitle='Re-fetch databases from Xata'
					isLoading={isLoading}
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
							title='No Xata databases found for this account'
							description='Create one in the Xata dashboard, then Refresh.'
						/>
					) : null}
					{filteredDatabases.map((database) => (
						<OptionRow
							key={databaseKey(database)}
							label={database.databaseName}
							description={`${database.workspaceName} · ${database.region}${database.postgresEnabled ? '' : ' · Postgres disabled'}`}
							selected={databaseKey(database) === selectedKey}
							onClick={() => handleSelect(database)}
						/>
					))}
				</ProviderList>

				{selected ? (
					<ProviderActionBar data-xata-action-bar className='space-y-3'>
						{selected.postgresEnabled ? null : (
							<p className='text-2xs text-subtle-foreground'>
								Xata reports this database as not reachable over Postgres. Enable
								its Postgres endpoint in the dashboard, then Refresh.
							</p>
						)}
						<ProviderCreateButton
							label='Create Xata Connection'
							isBuilding={isBuilding}
							disabled={!selected.postgresEnabled}
							onCreate={() => handleCreateConnection(selected)}
						/>
					</ProviderActionBar>
				) : null}
			</div>
		</ProviderConnectedCard>
	)
}
