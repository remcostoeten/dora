import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from '@studio/shared/ui/notifier'

export async function openProviderPage(providerName: string, url: string) {
	try {
		await openUrl(url)
	} catch (error) {
		toast.error(`Could not open ${providerName}`, {
			description: `Open ${url} in your browser.`
		})
		console.error(`Failed to open ${url}:`, error)
	}
}
