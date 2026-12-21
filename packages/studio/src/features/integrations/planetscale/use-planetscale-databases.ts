import { useMemo } from 'react'
import type { PlanetscaleDatabase } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listPlanetscaleDatabases } from './planetscale-api'

const NO_DATABASES: PlanetscaleDatabase[] = []

export function usePlanetscaleDatabases(organization: string | null) {
	const load = useMemo(
		() => (organization ? () => listPlanetscaleDatabases(organization) : null),
		[organization]
	)
	const { value: databases, ...request } = useProviderResource(load, NO_DATABASES)
	return { databases, ...request }
}
