import type { NeonOrganizationList } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listNeonOrganizations } from './neon-api'

const EMPTY: NeonOrganizationList = { organizations: [], requiresOrgId: true }

export function useNeonOrganizations(enabled: boolean) {
	const { value, ...request } = useProviderResource(enabled ? listNeonOrganizations : null, EMPTY)
	return { ...value, ...request }
}
