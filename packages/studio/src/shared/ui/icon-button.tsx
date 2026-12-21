import * as React from 'react'
import { Button } from './button'

const SIZES = {
	default: 'icon',
	sm: 'icon-sm',
	xs: 'icon-xs'
} as const

type Props = Omit<
	React.ComponentPropsWithoutRef<typeof Button>,
	'size' | 'asChild' | 'aria-label'
> & {
	label: string
	size?: keyof typeof SIZES
}

const IconButton = React.forwardRef<HTMLButtonElement, Props>(function IconButton(
	{ label, title = label, size = 'default', variant = 'ghost', type = 'button', ...props },
	ref
) {
	return (
		<Button
			{...props}
			ref={ref}
			type={type}
			variant={variant}
			size={SIZES[size]}
			aria-label={label}
			title={title}
		/>
	)
})

export { IconButton }
