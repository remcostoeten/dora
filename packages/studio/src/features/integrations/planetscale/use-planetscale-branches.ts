import { useMemo } from 'react'
import type { PlanetscaleBranch } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listPlanetscaleBranches } from './planetscale-api'

const NO_BRANCHES: PlanetscaleBranch[] = []

export function usePlanetscaleBranches(
	organization: string | null,
	database: string | null,
	defaultBranch: string
) {
	const load = useMemo(
		() =>
			organization && database
				? () => listPlanetscaleBranches(organization, database, defaultBranch)
				: null,
		[organization, database, defaultBranch]
	)
	const { value: branches, ...request } = useProviderResource(load, NO_BRANCHES)
	return { branches, ...request }
}
