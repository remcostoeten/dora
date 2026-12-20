import { AlertTriangle } from 'lucide-react'
import { Spinner } from '@studio/shared/ui/spinner'
import { useEffect, useState } from 'react'
import { Button } from '@studio/shared/ui/button'
import { Checkbox } from '@studio/shared/ui/checkbox'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle
} from '@studio/shared/ui/dialog'
import { Label } from '@studio/shared/ui/label'
import { RemoveContainerOptions } from '../types'

type Props = {
	containerNames: string[]
	open: boolean
	onOpenChange: (open: boolean) => void
	onConfirm: (options: RemoveContainerOptions) => void
	isRemoving: boolean
}

export function RemoveContainerDialog({
	containerNames,
	open,
	onOpenChange,
	onConfirm,
	isRemoving
}: Props) {
	const [removeVolumes, setRemoveVolumes] = useState(false)
	const count = containerNames.length
	const isBulk = count > 1

	useEffect(
		function resetOnOpen() {
			if (open) setRemoveVolumes(false)
		},
		[open]
	)

	function handleConfirm() {
		onConfirm({
			force: true,
			removeVolumes
		})
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle className='flex items-center gap-2 text-destructive-text'>
						<AlertTriangle className='h-5 w-5' />
						{isBulk ? `Remove ${count} containers` : 'Remove Container'}
					</DialogTitle>
					<DialogDescription>
						{isBulk ? (
							<>Are you sure you want to remove these containers?</>
						) : (
							<>
								Are you sure you want to remove <strong>{containerNames[0]}</strong>
								?
							</>
						)}
						<br />
						This action cannot be undone.
					</DialogDescription>
					{isBulk ? (
						<ul className='max-h-40 overflow-y-auto rounded-md border border-border px-3 py-2 font-mono text-xs'>
							{containerNames.map((name) => (
								<li key={name} className='truncate py-0.5'>
									{name}
								</li>
							))}
						</ul>
					) : null}
				</DialogHeader>

				<div className='py-4'>
					<div className='flex items-start space-x-2'>
						<Checkbox
							id='remove-volumes'
							checked={removeVolumes}
							onCheckedChange={(checked) => setRemoveVolumes(checked === true)}
						/>
						<div className='grid gap-1.5 leading-none'>
							<Label
								htmlFor='remove-volumes'
								className='text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70'
							>
								Also remove anonymous volumes
							</Label>
							<p className='text-xs text-muted-foreground'>
								Named volumes are kept, including the data volume Dora creates for
								persistent storage.
							</p>
						</div>
					</div>
				</div>

				<DialogFooter>
					<Button
						variant='outline'
						onClick={() => onOpenChange(false)}
						disabled={isRemoving}
					>
						Cancel
					</Button>
					<Button variant='destructive' onClick={handleConfirm} disabled={isRemoving}>
						{isRemoving ? (
							<>
								<Spinner className='mr-2 h-4 w-4' />
								Removing...
							</>
						) : isBulk ? (
							`Remove ${count} containers`
						) : (
							'Remove Container'
						)}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}
