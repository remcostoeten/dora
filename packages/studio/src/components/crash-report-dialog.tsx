import { openUrl } from '@tauri-apps/plugin-opener'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { siteConfig } from '@studio/config/site'
import { useIsTauri } from '@studio/core/data-provider'
import { commands, type CrashReport } from '@studio/lib/bindings'
import { useClipboard } from '@studio/shared/hooks/use-clipboard'
import { Button } from '@studio/shared/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle
} from '@studio/shared/ui/dialog'

/**
 * @name buildCrashIssueUrl
 * @description Builds a prefilled GitHub issue URL that carries only the Dora version and OS, never report text.
 * @example
 * buildCrashIssueUrl({ version: '0.48.0', os: 'linux x86_64' })
 */
function buildCrashIssueUrl(report: Pick<CrashReport, 'version' | 'os'>): string {
	const params = new URLSearchParams({
		title: `Crash: Dora ${report.version} closed unexpectedly`,
		body: [
			`Dora version: ${report.version}`,
			`OS: ${report.os}`,
			'',
			'What were you doing when Dora closed?',
			'',
			'Paste the crash report here (use "Copy report" in Dora).'
		].join('\n')
	})
	return `${siteConfig.links.issues}/new?${params.toString()}`
}

export function CrashReportDialog() {
	const isTauri = useIsTauri()
	const { hasCopied, copyToClipboard } = useClipboard()
	const [report, setReport] = useState<CrashReport | null>(null)

	useEffect(
		function loadPendingCrashReport() {
			if (!isTauri) return
			let cancelled = false
			void commands.getPendingCrashReport().then(function (result) {
				if (!cancelled && result.status === 'ok') setReport(result.data)
			})
			return function () {
				cancelled = true
			}
		},
		[isTauri]
	)

	function handleOpenChange(open: boolean) {
		if (open) return
		setReport(null)
		void commands.acknowledgeCrashReport()
	}

	if (!report) return null

	return (
		<Dialog open onOpenChange={handleOpenChange}>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle>Dora closed unexpectedly</DialogTitle>
					<DialogDescription>
						A crash report was saved. Copy it and open an issue so it can be fixed. The
						report stays on your machine unless you paste it somewhere.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter className='gap-2'>
					<Button
						variant='outline'
						onClick={function () {
							copyToClipboard(report.contents)
						}}
					>
						{hasCopied ? <Check className='h-4 w-4' /> : <Copy className='h-4 w-4' />}
						{hasCopied ? 'Copied' : 'Copy report'}
					</Button>
					<Button
						onClick={function () {
							void openUrl(buildCrashIssueUrl(report))
						}}
					>
						<ExternalLink className='h-4 w-4' />
						Open issue
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}
