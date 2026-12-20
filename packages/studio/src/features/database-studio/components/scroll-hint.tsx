import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { memo, useEffect, useState, RefObject } from 'react'
import { MoveHorizontal } from 'lucide-react'
import { useReducedMotionPreference } from '@studio/shared/hooks/use-reduced-motion'
import { cn } from '@studio/shared/utils/cn'

type Props = {
	containerRef: RefObject<HTMLElement>
	className?: string
}

const STORAGE_KEY = 'dora_has_seen_scroll_hint'
const VISIBLE_MS = 8000

export const ScrollHint = memo(function ScrollHint({ containerRef, className }: Props) {
	const [isVisible, setIsVisible] = useState(false)
	const [hasOverflow, setHasOverflow] = useState(false)
	const shouldReduceMotion = useReducedMotionPreference()

	useEffect(
		function watchOverflow() {
			const container = containerRef.current
			if (!container || localStorage.getItem(STORAGE_KEY)) return

			// The observer reports once on observe, after layout, so nothing is measured synchronously.
			const resizeObserver = new ResizeObserver(function checkOverflow() {
				setHasOverflow(container.scrollWidth > container.clientWidth)
			})
			resizeObserver.observe(container)

			return function () {
				resizeObserver.disconnect()
			}
		},
		[containerRef]
	)

	useEffect(
		function () {
			const hasSeen = localStorage.getItem(STORAGE_KEY)
			if (!hasSeen && hasOverflow) {
				// Small delay to let UI settle before showing hint
				const timer = setTimeout(function () {
					setIsVisible(true)
				}, 1000)
				return function () {
					clearTimeout(timer)
				}
			} else {
				setIsVisible(false)
			}
		},
		[hasOverflow]
	)

	useEffect(
		function () {
			const container = containerRef.current
			if (!container || !isVisible) return

			function handleScroll() {
				if (container && container.scrollLeft > 20) {
					setIsVisible(false)
					localStorage.setItem(STORAGE_KEY, 'true')
				}
			}

			container.addEventListener('scroll', handleScroll)
			return function () {
				container.removeEventListener('scroll', handleScroll)
			}
		},
		[containerRef, isVisible]
	)

	useEffect(() => {
		if (!isVisible) return
		const timer = setTimeout(() => {
			setIsVisible(false)
			localStorage.setItem(STORAGE_KEY, 'true')
		}, VISIBLE_MS)
		return () => clearTimeout(timer)
	}, [isVisible])

	function handleDismiss() {
		setIsVisible(false)
		localStorage.setItem(STORAGE_KEY, 'true')
	}

	return (
		<MotionConfig reducedMotion={shouldReduceMotion ? 'always' : 'user'}>
			<AnimatePresence>
				{isVisible && (
					<motion.div
						initial={{
							opacity: 0,
							transform: shouldReduceMotion ? 'translateY(0)' : 'translateY(8px)'
						}}
						animate={{ opacity: 1, transform: 'translateY(0)' }}
						exit={{
							opacity: 0,
							transform: shouldReduceMotion ? 'translateY(0)' : 'translateY(8px)'
						}}
						transition={{
							duration: shouldReduceMotion ? 0 : 0.18,
							ease: [0.23, 1, 0.32, 1]
						}}
						className={cn(
							'pointer-events-none absolute bottom-3 right-4 z-50',
							className
						)}
					>
						<button
							type='button'
							title='Dismiss'
							onClick={handleDismiss}
							className='pointer-events-auto flex min-h-7 select-none items-center gap-2 rounded-md border border-border bg-popover px-2.5 py-1 text-left text-xs text-muted-foreground shadow-md transition-colors hover:bg-focus hover:text-foreground focus-visible:bg-focus focus-visible:text-foreground'
						>
							<MoveHorizontal className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
							Shift + scroll or right-click drag to see more columns
						</button>
					</motion.div>
				)}
			</AnimatePresence>
		</MotionConfig>
	)
})
