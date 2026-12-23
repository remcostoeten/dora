import type { ReactNode } from 'react'
import { cn } from '@studio/shared/utils/cn'

type Props = {
	children: ReactNode
	className?: string
}

export function Kbd({ children, className }: Props) {
	return (
		<kbd
			className={cn(
				'inline-flex h-[18px] min-w-[17px] items-center justify-center whitespace-nowrap rounded-sm border border-border px-1 font-mono text-2xs text-muted-foreground',
				className
			)}
		>
			{children}
		</kbd>
	)
}
