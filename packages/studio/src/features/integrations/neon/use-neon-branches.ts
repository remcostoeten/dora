import { useMemo } from 'react'
import type { NeonBranch } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listNeonBranches } from './neon-api'

const NO_BRANCHES: NeonBranch[] = []

export function useNeonBranches(projectId: string | null) {
	const load = useMemo(() => (projectId ? () => listNeonBranches(projectId) : null), [projectId])
	const { value: branches, ...request } = useProviderResource(load, NO_BRANCHES)
	return { branches, ...request }
}
