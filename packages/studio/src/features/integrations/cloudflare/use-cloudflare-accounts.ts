import type { CloudflareAccount } from '@studio/lib/bindings'
import { useProviderResource } from '../_shared/use-provider-resource'
import { listCloudflareAccounts } from './cloudflare-api'

const NO_ACCOUNTS: CloudflareAccount[] = []

export function useCloudflareAccounts(enabled: boolean) {
	const { value: accounts, ...request } = useProviderResource(
		enabled ? listCloudflareAccounts : null,
		NO_ACCOUNTS
	)
	return { accounts, ...request }
}
