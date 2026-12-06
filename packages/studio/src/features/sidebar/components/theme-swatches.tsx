import { useEffect, useRef, useState } from 'react'
import {
	getAppearanceSettings,
	saveAppearanceSettings,
	applyAppearanceToDOM,
	resolveEffectiveTheme,
	type Theme
} from '@studio/shared/lib/appearance-store'
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/shared/ui/tooltip'
import { cn } from '@studio/shared/utils/cn'
import { THEME_OPTIONS } from './appearance-panel'

function useCurrentTheme() {
	const [theme, setTheme] = useState<Theme>(() => resolveEffectiveTheme(getAppearanceSettings()))

	useEffect(function listenForThemeChanges() {
		function handler() {
			setTheme(resolveEffectiveTheme(getAppearanceSettings()))
		}
		window.addEventListener('dora-appearance-change', handler)
		setTheme(resolveEffectiveTheme(getAppearanceSettings()))
		return function () {
			window.removeEventListener('dora-appearance-change', handler)
		}
	}, [])

	return [theme, setTheme] as const
}

export function ThemeSwatches() {
	const [currentTheme, setCurrentTheme] = useCurrentTheme()
	const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
	const activeIndex = THEME_OPTIONS.findIndex(function (option) {
		return option.value === currentTheme
	})
	const focusIndex = Math.max(0, activeIndex)

	function selectTheme(theme: Theme) {
		const updated = saveAppearanceSettings({ theme, followSystem: false })
		setCurrentTheme(theme)
		applyAppearanceToDOM(updated)
	}

	function moveTo(index: number) {
		const count = THEME_OPTIONS.length
		const next = (index + count) % count
		selectTheme(THEME_OPTIONS[next].value)
		buttonRefs.current[next]?.focus()
	}

	function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
		if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
			event.preventDefault()
			moveTo(index + 1)
		} else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
			event.preventDefault()
			moveTo(index - 1)
		}
	}

	return (
		<div role='radiogroup' aria-label='Theme' className='flex flex-wrap items-center'>
			{THEME_OPTIONS.map(function (option, index) {
				const isActive = index === activeIndex
				return (
					<Tooltip key={option.value}>
						<TooltipTrigger asChild>
							<button
								ref={function (node) {
									buttonRefs.current[index] = node
								}}
								type='button'
								role='radio'
								aria-checked={isActive}
								aria-label={option.name}
								tabIndex={index === focusIndex ? 0 : -1}
								onClick={function () {
									selectTheme(option.value)
								}}
								onKeyDown={function (event) {
									handleKeyDown(event, index)
								}}
								className={cn(
									'flex h-[18px] w-[18px] items-center justify-center rounded outline-none',
									isActive
										? 'bg-sidebar-accent focus-visible:bg-focus-strong'
										: 'hover:bg-sidebar-accent/60 focus-visible:bg-focus'
								)}
							>
								<span
									className={cn(
										'flex h-3 w-3 items-center justify-center rounded-full border border-sidebar-border',
										option.variant === 'light'
											? 'bg-neutral-100'
											: 'bg-neutral-900'
									)}
								>
									<span
										className='h-1.5 w-1.5 rounded-full'
										style={{ backgroundColor: option.accentColor }}
									/>
								</span>
							</button>
						</TooltipTrigger>
						<TooltipContent side='top' className='text-xs'>
							{option.name}
						</TooltipContent>
					</Tooltip>
				)
			})}
		</div>
	)
}
