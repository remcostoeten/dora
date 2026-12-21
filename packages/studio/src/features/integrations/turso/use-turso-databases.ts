import type { TursoDatabase } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listTursoDatabases } from './turso-api'

const NO_DATABASES: TursoDatabase[] = []

export function useTursoDatabases(enabled: boolean) {
	const { value: databases, ...request } = useProviderResource(
		enabled ? listTursoDatabases : null,
		NO_DATABASES
	)
	return { databases, ...request }
}
