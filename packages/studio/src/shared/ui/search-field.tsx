import { Search } from 'lucide-react'
import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@studio/shared/utils/cn'
import { Input } from './input'

const ICON_CLASSES = {
	default: 'left-3 text-muted-foreground',
	sm: 'left-2 text-subtle-foreground'
}

const INPUT_CLASSES = {
	default: 'h-9 pl-9',
	sm: 'h-7 pl-7 text-xs'
}

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'size' | 'placeholder'> & {
	placeholder: string
	size?: keyof typeof INPUT_CLASSES
}

export function SearchField({
	placeholder,
	size = 'default',
	className,
	'aria-label': ariaLabel = placeholder,
	...props
}: Props) {
	return (
		<div className='relative flex-1'>
			<Search
				className={cn(
					'pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2',
					ICON_CLASSES[size]
				)}
				aria-hidden='true'
			/>
			<Input
				{...props}
				placeholder={placeholder}
				aria-label={ariaLabel}
				className={cn(INPUT_CLASSES[size], className)}
			/>
		</div>
	)
}
