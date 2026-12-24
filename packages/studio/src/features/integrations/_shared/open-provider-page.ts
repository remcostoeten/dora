import { openUrl } from '@tauri-apps/plugin-opener'
import { isTauriRuntime } from '@studio/core/platform/runtime'
import { toast } from '@studio/shared/ui/notifier'

export async function openProviderPage(providerName: string, url: string) {
	if (!isTauriRuntime()) {
		window.open(url, '_blank', 'noopener,noreferrer')
		return
	}
	try {
		await openUrl(url)
	} catch (error) {
		toast.error(`Could not open ${providerName}`, {
			description: `Open ${url} in your browser.`
		})
		console.error(`Failed to open ${url}:`, error)
	}
}
