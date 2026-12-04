import { Minus, Square, X } from 'lucide-react'
import { useCallback, useState, useEffect } from 'react'
import { useSettings } from '@studio/core/settings'
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/shared/ui/tooltip'
import { cn } from '@studio/shared/utils/cn'

type Props = {
	className?: string
	placement?: 'header' | 'rail'
}

/**
 * @name isMacOS
 * @description Whether the app runs on macOS, where the native traffic lights stay in charge.
 * @example
 * if (isMacOS()) return null
 */
export function isMacOS(): boolean {
	return typeof navigator !== 'undefined' && /mac/i.test(navigator.userAgent)
}

export function WindowControls({ className, placement = 'header' }: Props) {
	const { settings } = useSettings()
	const isMac = isMacOS()
	const style = isMac ? 'custom' : settings.windowControlsStyle
	const position = isMac ? 'right' : settings.windowControlsPosition
	const isRail = placement === 'rail'
	const [isMaximized, setIsMaximized] = useState(false)
	const [isTauri, setIsTauri] = useState(false)

	useEffect(function checkTauriEnvironment() {
		const isTauriCheck =
			typeof window !== 'undefined' &&
			('__TAURI__' in window || '__TAURI_INTERNALS__' in window)
		setIsTauri(isTauriCheck)
	}, [])

	useEffect(
		function listenToWindowResize() {
			if (!isTauri) return

			async function checkMaximized() {
				try {
					const { getCurrentWindow } = await import('@tauri-apps/api/window')
					const appWindow = getCurrentWindow()
					const maximized = await appWindow.isMaximized()
					setIsMaximized(maximized)
				} catch {}
			}

			checkMaximized()

			async function setupListener() {
				try {
					const { getCurrentWindow } = await import('@tauri-apps/api/window')
					const appWindow = getCurrentWindow()
					const unlisten = await appWindow.onResized(function () {
						checkMaximized()
					})
					return unlisten
				} catch {
					return undefined
				}
			}

			let cleanup: (() => void) | undefined

			setupListener().then(function (unlisten) {
				cleanup = unlisten
			})

			return function () {
				if (cleanup) cleanup()
			}
		},
		[isTauri]
	)

	const handleMinimize = useCallback(
		async function () {
			if (!isTauri) return
			try {
				const { getCurrentWindow } = await import('@tauri-apps/api/window')
				const appWindow = getCurrentWindow()
				await appWindow.minimize()
			} catch (error) {
				console.error('Failed to minimize window:', error)
			}
		},
		[isTauri]
	)

	const handleMaximize = useCallback(
		async function () {
			if (!isTauri) return
			try {
				const { getCurrentWindow } = await import('@tauri-apps/api/window')
				const appWindow = getCurrentWindow()
				await appWindow.toggleMaximize()
			} catch (error) {
				console.error('Failed to toggle maximize:', error)
			}
		},
		[isTauri]
	)

	const handleClose = useCallback(
		async function () {
			if (!isTauri) return
			try {
				const { getCurrentWindow } = await import('@tauri-apps/api/window')
				const appWindow = getCurrentWindow()
				await appWindow.close()
			} catch (error) {
				console.error('Failed to close window:', error)
			}
		},
		[isTauri]
	)

	if (!isTauri) return null
	if ((position === 'left') !== isRail) return null

	if (style === 'macos') {
		return (
			<div
				className={cn('group flex items-center gap-2 px-1', className)}
				data-tauri-drag-region='false'
			>
				<button
					type='button'
					onClick={handleClose}
					className='flex h-3 w-3 items-center justify-center rounded-full bg-[#ff5f57] text-black/60 transition-opacity hover:opacity-90'
					aria-label='Close window'
				>
					<X className='h-2 w-2 opacity-0 transition-opacity group-hover:opacity-100' />
				</button>
				<button
					type='button'
					onClick={handleMinimize}
					className='flex h-3 w-3 items-center justify-center rounded-full bg-[#febc2e] text-black/60 transition-opacity hover:opacity-90'
					aria-label='Minimize window'
				>
					<Minus className='h-2 w-2 opacity-0 transition-opacity group-hover:opacity-100' />
				</button>
				<button
					type='button'
					onClick={handleMaximize}
					className='flex h-3 w-3 items-center justify-center rounded-full bg-[#28c840] text-black/60 transition-opacity hover:opacity-90'
					aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
				>
					<Square className='h-1.5 w-1.5 opacity-0 transition-opacity group-hover:opacity-100' />
				</button>
			</div>
		)
	}

	const tooltipSide = isRail ? 'right' : 'bottom'

	return (
		<div
			className={cn('flex items-center gap-1', isRail && 'flex-col', className)}
			data-tauri-drag-region='false'
		>
			<Tooltip>
				<TooltipTrigger asChild>
					<button
						type='button'
						onClick={handleMinimize}
						className='flex h-7 w-7 items-center justify-center rounded-md text-sidebar-foreground/80 transition-colors hover:bg-muted hover:text-foreground'
						aria-label='Minimize window'
					>
						<Minus className='h-4 w-4' />
					</button>
				</TooltipTrigger>
				<TooltipContent side={tooltipSide}>Minimize</TooltipContent>
			</Tooltip>

			<Tooltip>
				<TooltipTrigger asChild>
					<button
						type='button'
						onClick={handleMaximize}
						className='flex h-7 w-7 items-center justify-center rounded-md text-sidebar-foreground/80 transition-colors hover:bg-muted hover:text-foreground'
						aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
					>
						<Square className='h-3.5 w-3.5' />
					</button>
				</TooltipTrigger>
				<TooltipContent side={tooltipSide}>
					{isMaximized ? 'Restore' : 'Maximize'}
				</TooltipContent>
			</Tooltip>

			<Tooltip>
				<TooltipTrigger asChild>
					<button
						type='button'
						onClick={handleClose}
						className='flex h-7 w-7 items-center justify-center rounded-md text-sidebar-foreground/80 transition-colors hover:bg-destructive/90 hover:text-destructive-foreground'
						aria-label='Close window'
					>
						<X className='h-4 w-4' />
					</button>
				</TooltipTrigger>
				<TooltipContent side={tooltipSide}>Close</TooltipContent>
			</Tooltip>
		</div>
	)
}
