import type { XataDatabase } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listXataDatabases } from './xata-api'

const NO_DATABASES: XataDatabase[] = []

export function useXataDatabases(enabled: boolean) {
	const { value: databases, ...request } = useProviderResource(
		enabled ? listXataDatabases : null,
		NO_DATABASES
	)
	return { databases, ...request }
}
