import * as React from 'react'
import { cn } from '@studio/shared/utils/cn'

type Props = React.ComponentProps<'input'>

const Input = React.forwardRef<HTMLInputElement, Props>(function Input(
	{ className, type, ...props },
	ref
) {
	return (
		<input
			type={type}
			className={cn(
				'flex h-8 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm transition-colors duration-150 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:bg-focus aria-[invalid=true]:border-destructive-border disabled:cursor-not-allowed disabled:opacity-50',
				className
			)}
			ref={ref}
			{...props}
		/>
	)
})

export { Input }
