import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/shared/ui/tooltip'
import { cn } from '@studio/shared/utils/cn'
import { getEngineGaps, getSupportLevel, type SupportEngine } from '../support-levels'

type Props = {
	engine: SupportEngine
	className?: string
}

export function SupportBadge({ engine, className }: Props) {
	if (getSupportLevel(engine) !== 'beta') return null
	const gaps = getEngineGaps(engine)

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span
					data-support-level='beta'
					className={cn(
						'inline-flex h-4 items-center rounded-sm border border-border/70 px-1.5 text-[10px] font-normal leading-4 text-muted-foreground',
						className
					)}
				>
					Beta
				</span>
			</TooltipTrigger>
			<TooltipContent side='top' className='max-w-64'>
				<p className='font-medium'>Beta engine</p>
				{gaps.length > 0 ? (
					<ul className='mt-1 list-disc pl-4 text-muted-foreground'>
						{gaps.map((gap) => (
							<li key={gap}>{gap}</li>
						))}
					</ul>
				) : null}
			</TooltipContent>
		</Tooltip>
	)
}
