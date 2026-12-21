import type { PlanetscaleOrganization } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { getPlanetscaleAccount } from './planetscale-api'

const NO_ORGANIZATIONS: PlanetscaleOrganization[] = []

export function usePlanetscaleOrganizations(enabled: boolean) {
	const { value: organizations, ...request } = useProviderResource(
		enabled ? getPlanetscaleAccount : null,
		NO_ORGANIZATIONS
	)
	return { organizations, ...request }
}
