import { DesktopOnlyError } from '@studio/core/platform/runtime'

export async function openUrl(_url: string | URL, _openWith?: string): Promise<void> {
	throw new DesktopOnlyError()
}
