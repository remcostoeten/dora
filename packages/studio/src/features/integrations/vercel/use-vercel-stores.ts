import type { VercelStore } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listVercelStores } from './vercel-api'

const NO_STORES: VercelStore[] = []

export function useVercelStores(enabled: boolean) {
	const { value: stores, ...request } = useProviderResource(
		enabled ? listVercelStores : null,
		NO_STORES
	)
	return { stores, ...request }
}
