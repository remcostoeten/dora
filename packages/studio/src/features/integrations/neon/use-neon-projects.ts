import { useMemo } from 'react'
import type { NeonProjectList } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listNeonProjects } from './neon-api'

const EMPTY: NeonProjectList = { projects: [], unavailableProjectIds: [] }

export function useNeonProjects(enabled: boolean, orgId: string | null) {
	const load = useMemo(() => (enabled ? () => listNeonProjects(orgId) : null), [enabled, orgId])
	const { value, ...request } = useProviderResource(load, EMPTY)
	return { ...value, ...request }
}
