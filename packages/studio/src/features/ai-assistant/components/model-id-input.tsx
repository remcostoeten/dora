import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { AiModelOption } from '@studio/lib/bindings'
import { Input } from '@studio/shared/ui/input'
import { cn } from '@studio/shared/utils/cn'

type Props = {
	value: string
	onChange: (value: string) => void
	options: AiModelOption[]
	disabled?: boolean
	placeholder?: string
	className?: string
	id?: string
	'aria-label'?: string
	'aria-labelledby'?: string
}

const MAX_SUGGESTIONS = 12

export function filterModelOptions(options: AiModelOption[], query: string): AiModelOption[] {
	const normalized = query.trim().toLowerCase()
	const matches = normalized
		? options.filter(function (option) {
				return (
					option.id.toLowerCase().includes(normalized) ||
					option.label.toLowerCase().includes(normalized)
				)
			})
		: options

	return matches.slice(0, MAX_SUGGESTIONS)
}

export function ModelIdInput({
	value,
	onChange,
	options,
	disabled,
	placeholder,
	className,
	id,
	'aria-label': ariaLabel,
	'aria-labelledby': ariaLabelledBy
}: Props) {
	const [open, setOpen] = useState(false)
	const [activeIndex, setActiveIndex] = useState(-1)
	const containerRef = useRef<HTMLDivElement>(null)
	const listboxId = useId()

	const suggestions = useMemo(
		function () {
			return filterModelOptions(options, value)
		},
		[options, value]
	)

	const isPopupOpen = open && !disabled && suggestions.length > 0
	const boundedActiveIndex =
		activeIndex >= 0 && activeIndex < suggestions.length ? activeIndex : -1
	const activeOptionId =
		isPopupOpen && boundedActiveIndex >= 0
			? `${listboxId}-option-${boundedActiveIndex}`
			: undefined

	useEffect(function handleClickOutside() {
		function onPointerDown(event: PointerEvent) {
			if (!containerRef.current?.contains(event.target as Node)) {
				setOpen(false)
				setActiveIndex(-1)
			}
		}

		document.addEventListener('pointerdown', onPointerDown)
		return function () {
			document.removeEventListener('pointerdown', onPointerDown)
		}
	}, [])

	function selectOption(option: AiModelOption) {
		onChange(option.id)
		setOpen(false)
		setActiveIndex(-1)
	}

	return (
		<div ref={containerRef} className='relative'>
			<Input
				id={id}
				role='combobox'
				aria-autocomplete='list'
				aria-expanded={isPopupOpen}
				aria-controls={isPopupOpen ? listboxId : undefined}
				aria-activedescendant={activeOptionId}
				aria-label={ariaLabel}
				aria-labelledby={ariaLabelledBy}
				value={value}
				disabled={disabled}
				onChange={function (event) {
					onChange(event.target.value)
					setOpen(true)
					setActiveIndex(-1)
				}}
				onFocus={function () {
					setOpen(true)
				}}
				onBlur={function (event) {
					if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
						setOpen(false)
						setActiveIndex(-1)
					}
				}}
				onKeyDown={function (event) {
					if (event.key === 'ArrowDown') {
						event.preventDefault()
						if (!open) {
							setOpen(true)
							setActiveIndex(suggestions.length > 0 ? 0 : -1)
							return
						}
						if (suggestions.length > 0) {
							setActiveIndex((prev) =>
								prev < 0 ? 0 : (prev + 1) % suggestions.length
							)
						}
						return
					}
					if (event.key === 'ArrowUp') {
						event.preventDefault()
						if (!open) {
							setOpen(true)
							setActiveIndex(suggestions.length > 0 ? suggestions.length - 1 : -1)
							return
						}
						if (suggestions.length > 0) {
							setActiveIndex((prev) =>
								prev <= 0 ? suggestions.length - 1 : prev - 1
							)
						}
						return
					}
					if (event.key === 'Home' && isPopupOpen) {
						event.preventDefault()
						setActiveIndex(0)
						return
					}
					if (event.key === 'End' && isPopupOpen) {
						event.preventDefault()
						setActiveIndex(suggestions.length - 1)
						return
					}
					if (event.key === 'Enter' && isPopupOpen && boundedActiveIndex >= 0) {
						event.preventDefault()
						selectOption(suggestions[boundedActiveIndex])
						return
					}
					if (event.key === 'Escape') {
						setOpen(false)
						setActiveIndex(-1)
					}
				}}
				placeholder={placeholder}
				className={className}
				autoComplete='off'
				spellCheck={false}
			/>
			{isPopupOpen ? (
				<div
					id={listboxId}
					className='absolute z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-sidebar-border bg-sidebar py-1 shadow-lg'
					role='listbox'
				>
					{suggestions.map(function (option, index) {
						const isActive = index === boundedActiveIndex
						return (
							<button
								key={option.id}
								id={`${listboxId}-option-${index}`}
								type='button'
								role='option'
								aria-selected={isActive || option.id === value}
								className={cn(
									'flex w-full flex-col items-start gap-0.5 px-2 py-1.5 text-left',
									'transition-colors hover:bg-sidebar-accent focus-visible:bg-sidebar-accent focus-visible:outline-hidden',
									isActive && 'bg-sidebar-accent'
								)}
								onMouseEnter={function () {
									setActiveIndex(index)
								}}
								onMouseDown={function (event) {
									event.preventDefault()
								}}
								onClick={function () {
									selectOption(option)
								}}
							>
								<span className='font-mono text-xs text-sidebar-foreground'>
									{option.id}
								</span>
								{option.label !== option.id ? (
									<span className='text-[10px] text-muted-foreground'>
										{option.label}
									</span>
								) : null}
							</button>
						)
					})}
				</div>
			) : null}
		</div>
	)
}
