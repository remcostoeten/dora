import { Copy, Download, FileCode } from 'lucide-react'
import { useMemo } from 'react'
import { Button } from '@studio/shared/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle
} from '@studio/shared/ui/dialog'
import { useToast } from '@studio/shared/ui/use-toast'
import { toast as appToast } from '@studio/shared/ui/notifier'
import type { DockerContainer } from '../types'
import { generateDockerCompose } from '../utilities/docker-compose-generator'
import { isTauriRuntime } from '@studio/core/platform/runtime'
import { commands } from '@studio/lib/bindings'

type Props = {
	container: DockerContainer
	open: boolean
	onOpenChange: (open: boolean) => void
}

export function ComposeExportDialog({ container, open, onOpenChange }: Props) {
	const { toast } = useToast()
	const canSaveFile = isTauriRuntime()
	const yamlContent = useMemo(
		function () {
			return generateDockerCompose(container)
		},
		[container]
	)

	async function handleCopy() {
		try {
			await navigator.clipboard.writeText(yamlContent)
			toast({
				title: 'Copied to clipboard',
				description: 'Docker Compose configuration copied.'
			})
		} catch {
			toast({
				title: 'Failed to copy',
				variant: 'destructive'
			})
		}
	}

	async function handleDownload() {
		try {
			const result = await commands.saveTextFileDialog(
				'Export Docker Compose file',
				'docker-compose.yml',
				[{ name: 'YAML', extensions: ['yml', 'yaml'] }],
				yamlContent
			)
			if (result.status !== 'ok') {
				throw new Error(result.error.detail)
			}
			if (result.data) {
				toast({
					title: 'File Saved',
					description: `Saved to ${result.data}`,
					variant: 'success'
				})
			}
		} catch (error) {
			console.error('Failed to save file:', error)
			appToast.error('Failed to save file', {
				description: error instanceof Error ? error.message : String(error)
			})
		}
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className='sm:max-w-2xl'>
				<DialogHeader>
					<DialogTitle className='flex items-center gap-2'>
						<FileCode className='h-5 w-5 text-primary' />
						Export Docker Compose
					</DialogTitle>
					<DialogDescription>
						Generated configuration for <strong>{container.name}</strong>.
					</DialogDescription>
				</DialogHeader>

				<div className='mt-4 relative'>
					<pre className='p-4 rounded-lg bg-zinc-950 text-xs font-mono text-zinc-300 overflow-auto max-h-[400px] whitespace-pre-wrap border border-border'>
						{yamlContent}
					</pre>
				</div>

				<div className='flex items-center justify-end gap-2 mt-4'>
					{!canSaveFile && (
						<span className='mr-auto text-xs text-muted-foreground'>
							Saving to a file needs the desktop app.
						</span>
					)}
					<Button variant='outline' onClick={() => onOpenChange(false)}>
						Close
					</Button>
					<Button variant='secondary' onClick={handleCopy} className='gap-2'>
						<Copy className='h-4 w-4' />
						Copy
					</Button>
					<Button
						variant='default'
						onClick={handleDownload}
						disabled={!canSaveFile}
						className='gap-2'
					>
						<Download className='h-4 w-4' />
						Save as File
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	)
}
