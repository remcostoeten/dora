import { useMemo } from 'react'
import type { CloudflareD1Database } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listCloudflareDatabases } from './cloudflare-api'

const NO_DATABASES: CloudflareD1Database[] = []

export function useCloudflareDatabases(accountId: string | null) {
	const load = useMemo(
		() => (accountId ? () => listCloudflareDatabases(accountId) : null),
		[accountId]
	)
	const { value: databases, ...request } = useProviderResource(load, NO_DATABASES)
	return { databases, ...request }
}
