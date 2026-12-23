import type { KeyboardEvent, ReactNode } from 'react'
import { cn } from '@studio/shared/utils/cn'

type SegmentedProps<Value extends string> = {
	value: Value
	options: readonly { value: Value; label: string; icon?: ReactNode }[]
	onChange: (value: Value) => void
	label: string
}

export function SegmentedControl<Value extends string>({
	value,
	options,
	onChange,
	label
}: SegmentedProps<Value>) {
	return (
		<RadioGrid
			label={label}
			className='inline-flex gap-0.5 rounded-[7px] border border-border/70 bg-foreground/[0.03] p-0.5'
		>
			{options.map((option) => {
				const checked = option.value === value
				return (
					<button
						key={option.value}
						type='button'
						role='radio'
						aria-checked={checked}
						tabIndex={checked ? 0 : -1}
						onClick={() => onChange(option.value)}
						className={cn(
							'inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 text-xs font-medium transition-[background-color,scale] duration-(--focus-duration) ease-(--ease-out) focus-visible:bg-focus-strong focus-visible:text-foreground active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100',
							checked
								? 'bg-secondary text-foreground'
								: 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-secondary-foreground'
						)}
					>
						{option.icon}
						{option.label}
					</button>
				)
			})}
		</RadioGrid>
	)
}

type RadioGridProps = {
	label: string
	className?: string
	children: ReactNode
}

function columnsOf(items: HTMLElement[]) {
	const top = items[0].offsetTop
	const count = items.findIndex((item) => item.offsetTop !== top)
	return count === -1 ? items.length : Math.max(1, count)
}

function targetIndex(key: string, index: number, count: number, columns: number) {
	switch (key) {
		case 'ArrowRight':
			return index + 1
		case 'ArrowLeft':
			return index - 1
		case 'ArrowDown':
			return columns > 1 ? index + columns : index + 1
		case 'ArrowUp':
			return columns > 1 ? index - columns : index - 1
		case 'Home':
			return 0
		case 'End':
			return count - 1
		default:
			return null
	}
}

export function RadioGrid({ label, className, children }: RadioGridProps) {
	function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if (event.altKey || event.ctrlKey || event.metaKey) return
		const items = Array.from(
			event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])')
		)
		const index = items.indexOf(document.activeElement as HTMLElement)
		if (index < 0 || items.length === 0) return
		const next = targetIndex(event.key, index, items.length, columnsOf(items))
		if (next === null) return
		event.preventDefault()
		const target = items[Math.max(0, Math.min(items.length - 1, next))]
		target.focus()
		target.click()
	}

	return (
		<div role='radiogroup' aria-label={label} onKeyDown={handleKeyDown} className={className}>
			{children}
		</div>
	)
}
