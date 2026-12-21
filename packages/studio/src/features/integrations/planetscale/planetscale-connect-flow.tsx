import { useState } from 'react'
import { ChevronLeft, GitBranch } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import type { PlanetscaleBranch, PlanetscaleDatabase } from '@studio/lib/bindings'
import { Button } from '@studio/shared/ui/button'
import { Label } from '@studio/shared/ui/label'
import { toast } from '@studio/shared/ui/notifier'
import { OptionRow } from '@studio/shared/ui/option-row'
import { filterByQuery } from '../_shared/filter-by-query'
import { MockProviderConnectFlow } from '../_shared/mock-connect-flow'
import { PLANETSCALE_MOCK } from '../_shared/mock-provider-data'
import {
	ProviderActionBar,
	ProviderCard,
	ProviderConnectedCard,
	ProviderCreateButton,
	ProviderList,
	ProviderListEmpty,
	ProviderStepEmpty,
	ProviderTokenForm,
	ProviderToolbar
} from '../_shared/provider-connect-layout'
import type { ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import {
	createPlanetscalePassword,
	disconnectPlanetscale,
	isPlanetscaleConnected,
	savePlanetscaleToken
} from './planetscale-api'
import { usePlanetscaleBranches } from './use-planetscale-branches'
import { usePlanetscaleDatabases } from './use-planetscale-databases'
import { usePlanetscaleOrganizations } from './use-planetscale-organizations'

const TOKENS_URL = 'https://app.planetscale.com/settings/service-tokens'

type MysqlTarget = {
	host: string
	user: string
	password: string
	database: string
}

// The MySQL adapter only enables TLS through `require_ssl=true`, not `sslmode=require`.
function buildMysqlUrl(target: MysqlTarget): string {
	const user = encodeURIComponent(target.user)
	const password = encodeURIComponent(target.password)
	const database = encodeURIComponent(target.database)
	return `mysql://${user}:${password}@${target.host}:3306/${database}?require_ssl=true`
}

function describeBranch(branch: PlanetscaleBranch) {
	if (branch.isDefault) return 'Default branch'
	return branch.production ? 'Production' : 'Development'
}

export function PlanetscaleConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return <MockProviderConnectFlow config={PLANETSCALE_MOCK} onComplete={onComplete} />
	}

	return <PlanetscaleConnectFlowInner onComplete={onComplete} />
}

function PlanetscaleConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isPlanetscaleConnected,
		saveToken: savePlanetscaleToken,
		removeCredentials: disconnectPlanetscale
	})
	const { isConnected, setError } = auth
	const {
		organizations,
		isLoading: isLoadingOrganizations,
		error: organizationsError,
		refresh: refreshOrganizations
	} = usePlanetscaleOrganizations(isConnected)
	const organization = organizations[0]?.name ?? null
	const {
		databases,
		isLoading: isLoadingDatabases,
		error: databasesError,
		refresh: refreshDatabases
	} = usePlanetscaleDatabases(organization)
	const [query, setQuery] = useState('')
	const [selectedDatabaseName, setSelectedDatabaseName] = useState<string | null>(null)
	const [chosenBranchName, setChosenBranchName] = useState<string | null>(null)

	const selectedDatabase =
		databases.find((database) => database.name === selectedDatabaseName) ?? null
	const {
		branches,
		isLoading: isLoadingBranches,
		error: branchesError,
		refresh: refreshBranches
	} = usePlanetscaleBranches(
		organization,
		selectedDatabase?.name ?? null,
		selectedDatabase?.defaultBranch ?? ''
	)
	const selectedBranch =
		branches.find((branch) => branch.name === chosenBranchName) ??
		branches.find((branch) => branch.isDefault) ??
		branches[0] ??
		null

	const isLoading = isLoadingOrganizations || isLoadingDatabases
	const error = organizationsError ?? databasesError
	const refresh = organization ? refreshDatabases : refreshOrganizations
	const filteredDatabases = filterByQuery(databases, query, (database) => [database.name])
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target:
			selectedDatabase &&
			selectedBranch &&
			JSON.stringify([selectedDatabase.name, selectedBranch.name]),
		onComplete,
		onError: setError
	})

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setSelectedDatabaseName(null)
		setChosenBranchName(null)
		setQuery('')
		toast('PlanetScale disconnected', {
			description: 'Stored PlanetScale credentials were removed.'
		})
	}

	function handleSelectDatabase(databaseName: string | null) {
		setSelectedDatabaseName(databaseName)
		setChosenBranchName(null)
		setError(null)
	}

	function handleSelectBranch(branchName: string) {
		setChosenBranchName(branchName)
		setError(null)
	}

	function handleCreateConnection(databaseName: string, branchName: string) {
		if (!organization) return
		void build(async () => {
			const credential = await createPlanetscalePassword(
				organization,
				databaseName,
				branchName
			)
			return {
				name: `${databaseName}/${branchName}`,
				type: 'mysql',
				url: buildMysqlUrl({
					host: credential.host,
					user: credential.username,
					password: credential.password,
					database: databaseName
				}),
				status: 'idle'
			}
		})
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='PlanetScale'
				description='Add a service token to pick a database. Dora mints the MySQL password for you.'
				error={auth.error}
			>
				<ProviderTokenForm
					id='planetscale-token'
					label='Service token'
					placeholder='<token-id>:<token>'
					hint='Create a service token with the read_databases, read_branch, and create_password scopes. It is validated, then encrypted and stored on this device only.'
					providerName='PlanetScale'
					tokensUrl={TOKENS_URL}
					value={auth.token}
					onChange={auth.setToken}
					onSubmit={auth.submitToken}
					isSubmitting={auth.isSubmittingToken}
				/>
			</ProviderCard>
		)
	}

	function renderDatabases() {
		return (
			<div className='min-h-0 space-y-4'>
				<ProviderToolbar
					query={query}
					onQueryChange={setQuery}
					searchLabel='Search PlanetScale databases'
					onRefresh={refresh}
					refreshTitle='Re-fetch databases from PlanetScale'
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
							title='No PlanetScale databases found for this account'
							description='Create one in the PlanetScale dashboard, then Refresh.'
						/>
					) : null}
					{filteredDatabases.map((database) => (
						<OptionRow
							key={database.name}
							label={database.name}
							description={`Default branch: ${database.defaultBranch || 'unknown'}`}
							onClick={() => handleSelectDatabase(database.name)}
						/>
					))}
				</ProviderList>
			</div>
		)
	}

	function renderBranches(database: PlanetscaleDatabase) {
		return (
			<div className='min-h-0 space-y-4'>
				<div className='flex items-center justify-between gap-2'>
					<Button
						type='button'
						variant='quiet'
						size='inline'
						onClick={() => handleSelectDatabase(null)}
						className='[&_svg]:size-3.5'
					>
						<ChevronLeft />
						Databases
					</Button>
					<span className='truncate text-xs font-medium text-foreground'>
						{database.name}
					</span>
				</div>

				<div className='space-y-1.5'>
					<Label className='text-xs text-muted-foreground'>Branch</Label>
					<ProviderList
						className='max-h-[min(14rem,28vh)]'
						isLoading={isLoadingBranches}
						loadingLabel='Loading branches'
						error={branchesError}
						onRetry={refreshBranches}
					>
						{!isLoadingBranches && !branchesError && branches.length === 0 ? (
							<ProviderStepEmpty
								message='No branches found for this database.'
								onRetry={refreshBranches}
							/>
						) : null}
						{branches.map((branch) => (
							<OptionRow
								key={branch.name}
								leading={
									<GitBranch className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
								}
								label={branch.name}
								description={describeBranch(branch)}
								selected={branch === selectedBranch}
								onClick={() => handleSelectBranch(branch.name)}
							/>
						))}
					</ProviderList>
				</div>

				{selectedBranch ? (
					<ProviderActionBar>
						<ProviderCreateButton
							label='Create PlanetScale Connection'
							isBuilding={isBuilding}
							disabled={isLoadingBranches}
							onCreate={() =>
								handleCreateConnection(database.name, selectedBranch.name)
							}
						/>
					</ProviderActionBar>
				) : null}
			</div>
		)
	}

	return (
		<ProviderConnectedCard
			title='PlanetScale'
			accountLabel={organization?.trim() || null}
			disconnectHint='Remove this PlanetScale account connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			{selectedDatabase ? renderBranches(selectedDatabase) : renderDatabases()}
		</ProviderConnectedCard>
	)
}
