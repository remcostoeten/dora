import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { isTauriRuntime } from '@studio/core/platform/runtime'
import { openConnectionDialog } from '@studio/core/workspace-store'
import {
	disconnectCloudflare,
	isCloudflareConnected
} from '@studio/features/integrations/cloudflare/cloudflare-api'
import { disconnectNeon, isNeonConnected } from '@studio/features/integrations/neon/neon-api'
import {
	disconnectPlanetscale,
	isPlanetscaleConnected
} from '@studio/features/integrations/planetscale/planetscale-api'
import {
	disconnectPosthog,
	isPosthogConnected
} from '@studio/features/integrations/posthog/posthog-api'
import {
	disconnectSupabase,
	isSupabaseConnected
} from '@studio/features/integrations/supabase/supabase-api'
import { disconnectTurso, isTursoConnected } from '@studio/features/integrations/turso/turso-api'
import {
	disconnectVercel,
	isVercelConnected
} from '@studio/features/integrations/vercel/vercel-api'
import { disconnectXata, isXataConnected } from '@studio/features/integrations/xata/xata-api'
import { Button } from '@studio/shared/ui/button'
import { SettingCard, SettingGroup, SettingRow } from '../components/setting-primitives'

type Integration = {
	id: string
	name: string
	purpose: string
	isConnected: () => Promise<boolean>
	disconnect: () => Promise<void>
}

const INTEGRATIONS: Integration[] = [
	{
		id: 'neon',
		name: 'Neon',
		purpose: 'Lists Neon projects and branches as Postgres connections.',
		isConnected: isNeonConnected,
		disconnect: disconnectNeon
	},
	{
		id: 'vercel',
		name: 'Vercel',
		purpose: 'Imports databases attached to your Vercel projects.',
		isConnected: isVercelConnected,
		disconnect: disconnectVercel
	},
	{
		id: 'turso',
		name: 'Turso',
		purpose: 'Lists Turso databases and mints tokens for them.',
		isConnected: isTursoConnected,
		disconnect: disconnectTurso
	},
	{
		id: 'planetscale',
		name: 'PlanetScale',
		purpose: 'Lists PlanetScale databases and creates branch passwords.',
		isConnected: isPlanetscaleConnected,
		disconnect: disconnectPlanetscale
	},
	{
		id: 'supabase',
		name: 'Supabase',
		purpose: 'Lists Supabase projects and remembers their database passwords.',
		isConnected: isSupabaseConnected,
		disconnect: disconnectSupabase
	},
	{
		id: 'cloudflare',
		name: 'Cloudflare',
		purpose: 'Lists D1 databases in your Cloudflare accounts.',
		isConnected: isCloudflareConnected,
		disconnect: disconnectCloudflare
	},
	{
		id: 'xata',
		name: 'Xata',
		purpose: 'Lists Xata databases and builds their connection strings.',
		isConnected: isXataConnected,
		disconnect: disconnectXata
	},
	{
		id: 'posthog',
		name: 'PostHog',
		purpose: 'Runs HogQL queries against your PostHog project.',
		isConnected: isPosthogConnected,
		disconnect: disconnectPosthog
	}
]

function IntegrationRow({ integration, desktop }: { integration: Integration; desktop: boolean }) {
	const queryClient = useQueryClient()
	const queryKey = ['settings', 'integrations', integration.id]
	const [armed, setArmed] = useState(false)
	const status = useQuery({
		queryKey,
		queryFn: integration.isConnected,
		enabled: desktop
	})
	const disconnect = useMutation({
		mutationFn: integration.disconnect,
		onSettled: () => {
			setArmed(false)
			void queryClient.invalidateQueries({ queryKey })
		}
	})

	const connected = status.data === true

	function describe() {
		if (!desktop) return 'Only available in the desktop app.'
		if (disconnect.isError) return 'Disconnecting failed. Try again.'
		if (status.isPending) return 'Checking…'
		if (status.isError) return "Couldn't read the connection status."
		return connected ? `Connected. ${integration.purpose}` : integration.purpose
	}

	return (
		<SettingRow
			focusId={`integrations-${integration.id}`}
			label={integration.name}
			help={describe()}
			helpTone={disconnect.isError || status.isError ? 'error' : 'default'}
		>
			{connected ? (
				<Button
					variant={armed ? 'destructive' : 'outline'}
					size='sm'
					disabled={disconnect.isPending}
					onClick={(event) => {
						if (armed) {
							disconnect.mutate()
							return
						}
						event.currentTarget.focus({ preventScroll: true })
						setArmed(true)
					}}
					onBlur={() => setArmed(false)}
					className='h-7 text-xs'
				>
					{disconnect.isPending
						? 'Disconnecting…'
						: armed
							? 'Confirm disconnect'
							: 'Disconnect'}
				</Button>
			) : (
				<Button
					variant='outline'
					size='sm'
					disabled={!desktop || status.isPending}
					onClick={() => openConnectionDialog()}
					className='h-7 text-xs'
				>
					Connect
				</Button>
			)}
		</SettingRow>
	)
}

export function IntegrationsScreen() {
	const desktop = isTauriRuntime()
	return (
		<SettingGroup
			label='Accounts'
			help='Tokens are stored encrypted on this device. Disconnecting removes them; connections you already added stay.'
		>
			<SettingCard>
				{INTEGRATIONS.map((integration) => (
					<IntegrationRow
						key={integration.id}
						integration={integration}
						desktop={desktop}
					/>
				))}
			</SettingCard>
		</SettingGroup>
	)
}
