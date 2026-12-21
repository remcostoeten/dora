import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@studio/shared/utils/cn'
import { selectionClass } from './selection'

type ChipTone = 'accent' | 'primary'

type ChipProps = Omit<ComponentPropsWithoutRef<'button'>, 'aria-pressed'> & {
	selected: boolean
	tone?: ChipTone
}

function toneClass(tone: ChipTone, selected: boolean) {
	if (tone === 'primary') {
		return selected
			? 'border-primary bg-primary/10 text-primary'
			: 'border-sidebar-border text-muted-foreground hover:bg-sidebar-accent/40'
	}
	return cn(selectionClass(selected), selected ? 'text-foreground' : 'text-muted-foreground')
}

export function Chip({ selected, tone = 'accent', className, ...props }: ChipProps) {
	return (
		<button
			type='button'
			{...props}
			aria-pressed={selected}
			className={cn(
				'inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs transition-colors focus-visible:bg-focus active:bg-focus-strong',
				toneClass(tone, selected),
				className
			)}
		/>
	)
}
