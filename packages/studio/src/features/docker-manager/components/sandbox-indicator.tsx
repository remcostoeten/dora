import { Lock } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/shared/ui/tooltip'

type Props = {
	className?: string
}

export function SandboxIndicator({ className = '' }: Props) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type='button'
					aria-label='Sandbox mode is active'
					className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-soft border border-success-border ${className}`}
				>
					<Lock className='h-3.5 w-3.5 text-success-text' />
					<span className='text-xs font-medium text-success-text'>
						Sandbox Mode Active
					</span>
				</button>
			</TooltipTrigger>
			<TooltipContent side='bottom' className='max-w-xs'>
				<p className='text-sm'>
					Only connections to local Docker containers and trusted hosts are allowed.
					Remote database connections are blocked for safety.
				</p>
			</TooltipContent>
		</Tooltip>
	)
}
