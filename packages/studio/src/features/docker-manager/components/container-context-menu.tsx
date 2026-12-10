import { Play, RotateCw, Square, Trash2 } from 'lucide-react'
import {
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator
} from '@studio/shared/ui/context-menu'
import type { ContainerActionType, DockerContainer } from '../types'

type Props = {
	targets: DockerContainer[]
	onAction: (action: ContainerActionType) => void
	onRemove: () => void
}

export function ContainerContextMenu({ targets, onAction, onRemove }: Props) {
	const count = targets.length
	const suffix = count > 1 ? ` ${count} containers` : ''
	const anyRunning = targets.some((container) => container.state === 'running')
	const anyStopped = targets.some((container) => container.state !== 'running')

	return (
		<ContextMenuContent className='w-52'>
			<ContextMenuItem disabled={!anyStopped} onClick={() => onAction('start')}>
				<Play />
				Start{suffix}
			</ContextMenuItem>
			<ContextMenuItem disabled={!anyRunning} onClick={() => onAction('stop')}>
				<Square />
				Stop{suffix}
			</ContextMenuItem>
			<ContextMenuItem disabled={!anyRunning} onClick={() => onAction('restart')}>
				<RotateCw />
				Restart{suffix}
			</ContextMenuItem>
			<ContextMenuSeparator />
			<ContextMenuItem variant='destructive' disabled={count === 0} onClick={onRemove}>
				<Trash2 />
				Remove{suffix}
			</ContextMenuItem>
		</ContextMenuContent>
	)
}
