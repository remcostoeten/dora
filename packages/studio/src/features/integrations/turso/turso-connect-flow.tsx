import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, RefreshCw, Terminal } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { DesktopOnlyNotice } from '@studio/core/platform'
import type { TursoDatabase, TursoOrganization } from '@studio/lib/bindings'
import { Button } from '@studio/shared/ui/button'
import { EmptyState } from '@studio/shared/ui/empty-state'
import {
	ProjectIllustration,
	SearchIllustration
} from '@studio/shared/ui/empty-state-illustrations'
import { IconButton } from '@studio/shared/ui/icon-button'
import { toast } from '@studio/shared/ui/notifier'
import { OptionRow } from '@studio/shared/ui/option-row'
import { SearchField } from '@studio/shared/ui/search-field'
import { Spinner } from '@studio/shared/ui/spinner'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { filterByQuery } from '../_shared/filter-by-query'
import { openProviderPage } from '../_shared/open-provider-page'
import {
	ProviderCard,
	ProviderConnectedCard,
	ProviderCreateButton,
	ProviderList,
	ProviderTokenForm
} from '../_shared/provider-connect-layout'
import type { ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { useProviderAuth } from '../_shared/use-provider-auth'
import { useProviderResource } from '../_shared/use-provider-resource'
import {
	buildTursoConnectionUrl,
	createTursoToken,
	disconnectTurso,
	getTursoAccount,
	installTursoCli,
	isTursoCliAvailable,
	isTursoCliLoggedIn,
	isTursoConnected,
	loginTursoCli,
	mintTursoToken,
	saveTursoToken
} from './turso-api'
import { useTursoDatabases } from './use-turso-databases'

const TOKENS_DASHBOARD_URL = 'https://app.turso.tech/settings/tokens'
const CLI_INSTALL_URL = 'https://docs.turso.tech/cli/installation'
const CLI_INSTALL_CMD = 'curl -sSfL https://get.tur.so/install.sh | bash'

const NO_ORGANIZATIONS: TursoOrganization[] = []

type CliStatus = {
	available: boolean
	loggedIn: boolean
}

const CLI_MISSING: CliStatus = { available: false, loggedIn: false }

async function detectTursoCli(): Promise<CliStatus> {
	const available = await isTursoCliAvailable().catch(() => false)
	if (!available) return CLI_MISSING
	return { available, loggedIn: await isTursoCliLoggedIn().catch(() => false) }
}

function describeAccount(organizations: TursoOrganization[]) {
	const primary = organizations[0]
	if (!primary) return null
	const name = primary.name?.trim() ? primary.name : primary.slug
	return organizations.length > 1 ? `${name} +${organizations.length - 1}` : name
}

function databaseKey(database: TursoDatabase) {
	return `${database.organizationSlug}/${database.name}`
}

function DividerLabel({ children }: { children: string }) {
	return (
		<div className='flex items-center gap-3 py-1'>
			<span className='h-px flex-1 bg-border/60' />
			<span className='text-2xs uppercase tracking-[0.18em] text-subtle-foreground'>
				{children}
			</span>
			<span className='h-px flex-1 bg-border/60' />
		</div>
	)
}

export function TursoConnectFlow({ onComplete }: ProviderFlowProps) {
	const isTauri = useIsTauri()

	if (!isTauri) {
		return (
			<DesktopOnlyNotice
				title='Turso lives in the desktop app'
				description='Encrypted token storage and database discovery need the native app. Download Dora to connect your Turso databases.'
			/>
		)
	}

	return <TursoConnectFlowInner onComplete={onComplete} />
}

function TursoConnectFlowInner({ onComplete }: ProviderFlowProps) {
	const auth = useProviderAuth({
		checkConnected: isTursoConnected,
		saveToken: saveTursoToken,
		removeCredentials: disconnectTurso
	})
	const { isConnected, setError } = auth
	const { value: organizations } = useProviderResource(
		isConnected ? getTursoAccount : null,
		NO_ORGANIZATIONS
	)
	const { databases, isLoading, error, refresh } = useTursoDatabases(isConnected)
	const [query, setQuery] = useState('')
	const [selectedKey, setSelectedKey] = useState<string | null>(null)
	const [cli, setCli] = useState(CLI_MISSING)
	const [cliError, setCliError] = useState<string | null>(null)
	const [isLoggingIn, setIsLoggingIn] = useState(false)
	const [isInstallingCli, setIsInstallingCli] = useState(false)
	const [isReprobingCli, setIsReprobingCli] = useState(false)
	const probeIdRef = useRef(0)

	const selected = databases.find((database) => databaseKey(database) === selectedKey) ?? null
	const filteredDatabases = filterByQuery(databases, query, (database) => [
		database.name,
		database.organizationSlug,
		database.primaryRegion
	])
	const { isBuilding, build, cancelBuild } = useConnectionBuild({
		target: selected && databaseKey(selected),
		onComplete,
		onError: setError
	})

	const probeCli = useCallback(async () => {
		const probeId = ++probeIdRef.current
		const status = await detectTursoCli()
		if (probeId === probeIdRef.current) setCli(status)
		return status
	}, [])

	useEffect(
		function detectTursoCliOnMount() {
			void probeCli()
		},
		[probeCli]
	)

	// The CLI is often installed or signed in from a terminal next to Dora.
	useEffect(
		function reprobeOnFocus() {
			if (cli.available && cli.loggedIn) return
			function onFocus() {
				void probeCli()
			}
			window.addEventListener('focus', onFocus)
			return () => window.removeEventListener('focus', onFocus)
		},
		[cli, probeCli]
	)

	function clearErrors() {
		setCliError(null)
		setError(null)
	}

	async function handleSubmitToken() {
		setCliError(null)
		await auth.submitToken()
	}

	async function handleMintWithCli() {
		setCliError(null)
		const connected = await auth.authorizeInBrowser(mintTursoToken)
		// An expired CLI session makes minting fail, so the sign-in step has to come back.
		if (!connected) void probeCli()
	}

	async function handleSignIn() {
		setIsLoggingIn(true)
		clearErrors()
		try {
			await loginTursoCli()
			const { loggedIn } = await probeCli()
			toast(loggedIn ? 'Signed in to Turso' : "Sign-in didn't complete", {
				description: loggedIn
					? 'Click "Mint a token with the Turso CLI" to connect.'
					: 'Try again, or paste a token manually below.'
			})
		} catch (caught) {
			setCliError(formatBackendError(caught))
		} finally {
			setIsLoggingIn(false)
		}
	}

	async function handleInstallCli() {
		setIsInstallingCli(true)
		clearErrors()
		try {
			await installTursoCli()
			// A freshly written binary can take a moment to become resolvable.
			let status = await probeCli()
			for (let attempt = 0; attempt < 5 && !status.available; attempt++) {
				await new Promise((resolve) => {
					setTimeout(resolve, 600)
				})
				status = await probeCli()
			}
			toast('Turso CLI installed', {
				description: !status.available
					? 'CLI installed but not detected yet. Click "Re-check" below, or restart Dora.'
					: status.loggedIn
						? 'Click "Mint a token with the Turso CLI" to connect.'
						: 'Next, click "Sign in to Turso" to authenticate.'
			})
		} catch (caught) {
			setCliError(formatBackendError(caught))
		} finally {
			setIsInstallingCli(false)
		}
	}

	async function handleRecheckCli() {
		setIsReprobingCli(true)
		clearErrors()
		const { available } = await probeCli()
		setIsReprobingCli(false)
		if (available) return
		toast('Turso CLI still not found', {
			description:
				"If it's installed, make sure `turso --version` works in your terminal, then try again."
		})
	}

	async function handleCopyInstallCommand() {
		try {
			await navigator.clipboard.writeText(CLI_INSTALL_CMD)
		} catch (caught) {
			toast.error('Could not copy the install command', { description: CLI_INSTALL_CMD })
			console.error('Failed to copy the Turso CLI install command:', caught)
		}
	}

	async function handleDisconnect() {
		cancelBuild()
		if (!(await auth.disconnect())) return
		setCliError(null)
		setSelectedKey(null)
		setQuery('')
		toast('Turso disconnected', {
			description: 'Stored Turso credentials were removed.'
		})
	}

	function handleSelect(database: TursoDatabase) {
		setSelectedKey(databaseKey(database))
		setError(null)
	}

	function handleCreateConnection(database: TursoDatabase) {
		void build(async () => ({
			name: database.name,
			type: 'libsql',
			url: buildTursoConnectionUrl(database.hostname),
			authToken: await createTursoToken(database.organizationSlug, database.name),
			status: 'idle'
		}))
	}

	function renderCliMint() {
		const isMinting = auth.isAuthorizingInBrowser
		return (
			<>
				<Button
					type='button'
					onClick={() => void handleMintWithCli()}
					disabled={isMinting}
					className='w-full gap-2'
				>
					{isMinting ? (
						<Spinner className='h-3.5 w-3.5' />
					) : (
						<Terminal className='h-3.5 w-3.5' />
					)}
					{isMinting ? 'Minting via Turso CLI…' : 'Mint a token with the Turso CLI'}
				</Button>
				<p className='text-xs text-subtle-foreground'>
					Dora runs the Turso CLI to mint a token for you, no copy-paste needed.
				</p>
			</>
		)
	}

	function renderCliSignIn() {
		return (
			<>
				<Button
					type='button'
					onClick={() => void handleSignIn()}
					disabled={isLoggingIn}
					className='w-full gap-2'
				>
					{isLoggingIn ? (
						<Spinner className='h-3.5 w-3.5' />
					) : (
						<Terminal className='h-3.5 w-3.5' />
					)}
					{isLoggingIn ? 'Waiting for Turso sign-in…' : 'Sign in to Turso'}
				</Button>
				<p className='text-xs text-subtle-foreground'>
					{isLoggingIn
						? "A browser window opened to finish sign-in. Come back here once it's done."
						: "You're not signed in to the Turso CLI. This opens a browser to authenticate, then Dora can mint a token for you."}
				</p>
			</>
		)
	}

	function renderCliInstall() {
		return (
			<>
				<Button
					type='button'
					variant='outline'
					onClick={() => void openProviderPage('Turso', TOKENS_DASHBOARD_URL)}
					className='w-full gap-2 border-border/70'
				>
					<ExternalLink className='h-3.5 w-3.5' />
					Create a token in the Turso dashboard
				</Button>
				<p className='text-xs text-subtle-foreground'>
					Opens <span className='font-mono text-2xs'>app.turso.tech/settings/tokens</span>
					. Create a token there, then paste it below.
				</p>
				<div className='space-y-1'>
					<p className='text-xs text-subtle-foreground'>
						Or let Dora install the Turso CLI for one-click minting:
					</p>
					<Button
						type='button'
						variant='outline'
						onClick={() => void handleInstallCli()}
						disabled={isInstallingCli}
						className='w-full gap-2 border-border/70'
					>
						{isInstallingCli ? (
							<Spinner className='h-3.5 w-3.5' />
						) : (
							<Terminal className='h-3.5 w-3.5' />
						)}
						{isInstallingCli ? 'Installing Turso CLI…' : 'Install Turso CLI'}
					</Button>
					<div className='flex items-center gap-2 border border-border/60 bg-background/70 px-3 py-2'>
						<code className='flex-1 truncate font-mono text-2xs text-foreground/80'>
							{CLI_INSTALL_CMD}
						</code>
						<IconButton
							label='Copy install command'
							variant='quiet'
							size='xs'
							onClick={() => void handleCopyInstallCommand()}
							className='size-auto shrink-0'
						>
							<Copy />
						</IconButton>
						<IconButton
							label='Open install docs'
							variant='quiet'
							size='xs'
							onClick={() => void openProviderPage('the Turso docs', CLI_INSTALL_URL)}
							className='size-auto shrink-0 [&_svg]:size-3'
						>
							<ExternalLink />
						</IconButton>
					</div>
					<div className='flex items-center justify-between gap-2 pt-0.5'>
						<p className='text-2xs text-subtle-foreground'>
							Already have the Turso CLI?
						</p>
						<Button
							type='button'
							variant='quiet'
							size='inline'
							onClick={() => void handleRecheckCli()}
							disabled={isReprobingCli || isInstallingCli}
							className='shrink-0 gap-1.5'
						>
							{isReprobingCli ? <Spinner className='h-3 w-3' /> : <RefreshCw />}
							Re-check
						</Button>
					</div>
				</div>
			</>
		)
	}

	function renderCli() {
		if (!cli.available) return renderCliInstall()
		return cli.loggedIn ? renderCliMint() : renderCliSignIn()
	}

	if (!isConnected) {
		return (
			<ProviderCard
				title='Turso'
				description='Add an API token to pick a database. Dora mints the auth token for you.'
				error={auth.error ?? cliError}
			>
				<div className='space-y-2'>
					<div className='space-y-2'>
						{renderCli()}
						<DividerLabel>
							{cli.available ? 'or paste manually' : 'paste token'}
						</DividerLabel>
					</div>
					<ProviderTokenForm
						id='turso-token'
						label='Platform API token'
						placeholder='Paste your Turso API token'
						hint='Token is validated then encrypted and stored on this device only.'
						providerName='Turso'
						tokensUrl={TOKENS_DASHBOARD_URL}
						linkLabel='Turso dashboard'
						value={auth.token}
						onChange={auth.setToken}
						onSubmit={handleSubmitToken}
						isSubmitting={auth.isSubmittingToken}
					/>
				</div>
			</ProviderCard>
		)
	}

	function renderEmptyList() {
		if (isLoading || error || filteredDatabases.length > 0) return null
		if (databases.length > 0) {
			return (
				<EmptyState
					size='sm'
					illustration={<SearchIllustration />}
					title='No matching databases'
					description='No Turso databases match your search.'
					actions={[
						{
							id: 'clear-turso-search',
							label: 'Clear search',
							variant: 'secondary',
							onClick: () => setQuery('')
						}
					]}
				/>
			)
		}
		return (
			<EmptyState
				size='sm'
				illustration={<ProjectIllustration />}
				title='No Turso databases found'
				description='Create a database in your Turso dashboard, then refresh this list.'
				actions={[
					{
						id: 'refresh-turso',
						label: 'Refresh',
						icon: <RefreshCw />,
						variant: 'secondary',
						onClick: () => void refresh()
					},
					{
						id: 'open-turso-dashboard',
						label: 'Open Turso dashboard',
						icon: <ExternalLink />,
						variant: 'secondary',
						onClick: () => void openProviderPage('Turso', 'https://app.turso.tech')
					}
				]}
			/>
		)
	}

	return (
		<ProviderConnectedCard
			title='Turso'
			accountLabel={describeAccount(organizations)}
			disconnectHint='Remove this Turso account connection so you can connect a different one'
			onDisconnect={handleDisconnect}
			error={auth.error}
		>
			<div className='space-y-4'>
				<SearchField
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					placeholder='Search Turso databases'
					className='bg-background/70'
				/>

				<ProviderList
					className='max-h-44'
					isLoading={isLoading}
					loadingLabel='Loading databases'
					error={error}
					onRetry={refresh}
				>
					{renderEmptyList()}
					{filteredDatabases.map((database) => (
						<OptionRow
							key={databaseKey(database)}
							label={database.name}
							description={
								database.primaryRegion
									? `${database.organizationSlug} · ${database.primaryRegion}`
									: database.organizationSlug
							}
							selected={databaseKey(database) === selectedKey}
							onClick={() => handleSelect(database)}
						/>
					))}
				</ProviderList>

				{selected ? (
					<ProviderCreateButton
						label='Create Turso Connection'
						isBuilding={isBuilding}
						onCreate={() => handleCreateConnection(selected)}
					/>
				) : null}
			</div>
		</ProviderConnectedCard>
	)
}
