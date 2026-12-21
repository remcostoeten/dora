import * as React from 'react'
import { cn } from '@studio/shared/utils/cn'

type Props = React.ComponentPropsWithoutRef<'textarea'>

const Textarea = React.forwardRef<HTMLTextAreaElement, Props>(function Textarea(
	{ className, ...props },
	ref
) {
	return (
		<textarea
			className={cn(
				'w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-colors duration-150 placeholder:text-muted-foreground focus-visible:bg-focus aria-[invalid=true]:border-destructive-border disabled:cursor-not-allowed disabled:opacity-50',
				className
			)}
			ref={ref}
			{...props}
		/>
	)
})

export { Textarea }
