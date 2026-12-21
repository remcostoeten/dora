import { Check } from 'lucide-react'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { cn } from '@studio/shared/utils/cn'
import { selectionClass, type SelectionAccent } from './selection'

type Props = Omit<ComponentPropsWithoutRef<'button'>, 'children' | 'aria-pressed'> & {
	label: string
	description: string
	leading?: ReactNode
	selected?: boolean
	accent?: SelectionAccent
}

export function OptionRow({
	label,
	description,
	leading,
	selected,
	accent,
	className,
	...props
}: Props) {
	return (
		<button
			type='button'
			{...props}
			aria-pressed={selected}
			className={cn(
				'flex w-full items-center gap-3 border px-3 py-2.5 text-left transition-colors focus-visible:bg-focus active:bg-focus-strong',
				selectionClass(selected === true, accent),
				className
			)}
		>
			{leading}
			<span className='min-w-0 flex-1'>
				<span className='block truncate text-sm font-medium text-foreground'>{label}</span>
				<span className='block truncate text-xs text-muted-foreground'>{description}</span>
			</span>
			{selected ? <Check className='h-4 w-4 text-emerald-500' /> : null}
		</button>
	)
}
