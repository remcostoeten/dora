import type { SupabaseProject } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listSupabaseProjects } from './supabase-api'

const NO_PROJECTS: SupabaseProject[] = []

export function useSupabaseProjects(enabled: boolean) {
	const { value: projects, ...request } = useProviderResource(
		enabled ? listSupabaseProjects : null,
		NO_PROJECTS
	)
	return { projects, ...request }
}
