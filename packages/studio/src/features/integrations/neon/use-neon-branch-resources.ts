import { useMemo } from 'react'
import type { NeonBranchDatabase, NeonRole } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listNeonBranchDatabases, listNeonBranchRoles } from './neon-api'

const NO_DATABASES: NeonBranchDatabase[] = []
const NO_ROLES: NeonRole[] = []

export function useNeonBranchResources(projectId: string | null, branchId: string | null) {
	const loadDatabases = useMemo(
		() => (projectId && branchId ? () => listNeonBranchDatabases(projectId, branchId) : null),
		[projectId, branchId]
	)
	const loadRoles = useMemo(
		() => (projectId && branchId ? () => listNeonBranchRoles(projectId, branchId) : null),
		[projectId, branchId]
	)
	const databases = useProviderResource(loadDatabases, NO_DATABASES)
	const roles = useProviderResource(loadRoles, NO_ROLES)

	return {
		databases: databases.value,
		isLoadingDatabases: databases.isLoading,
		databasesError: databases.error,
		refreshDatabases: databases.refresh,
		roles: roles.value,
		isLoadingRoles: roles.isLoading,
		rolesError: roles.error,
		refreshRoles: roles.refresh
	}
}
