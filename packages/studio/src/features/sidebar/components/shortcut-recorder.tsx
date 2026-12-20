import { RotateCcw, Keyboard } from 'lucide-react'
import { useState, useEffect, useRef, useCallback } from 'react'
import { formatShortcutList, type ShortcutConflictEventDetail } from '@studio/core/shortcuts'
import { Button } from '@studio/shared/ui/button'
import { cn } from '@studio/shared/utils/cn'

type Props = {
	value: string | string[]
	onChange: (value: string | string[]) => boolean | void
	onReset: () => void
	isDefault: boolean
	actionLabel: string
	conflict?: string | null
}

const CHORD_TIMEOUT_MS = 750

const STANDALONE_MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'ContextMenu'])

export function isMacPlatform(): boolean {
	if (typeof navigator === 'undefined') return false
	return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
}

export function eventToShortcutToken(
	e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
	mac: boolean = isMacPlatform()
): string | null {
	if (STANDALONE_MODIFIERS.has(e.key)) return null

	const modifiers: string[] = []
	if (mac) {
		if (e.metaKey) modifiers.push('mod')
		if (e.ctrlKey) modifiers.push('ctrl')
	} else {
		if (e.ctrlKey) modifiers.push('mod')
		if (e.metaKey) modifiers.push('meta')
	}
	if (e.altKey) modifiers.push('alt')
	if (e.shiftKey) modifiers.push('shift')

	let key = e.key.toLowerCase()
	if (key === ' ') key = 'space'
	if (key === 'arrowup') key = 'up'
	if (key === 'arrowdown') key = 'down'
	if (key === 'arrowleft') key = 'left'
	if (key === 'arrowright') key = 'right'

	return [...modifiers, key].join('+')
}

export function ShortcutRecorder({
	value,
	onChange,
	onReset,
	isDefault,
	actionLabel,
	conflict
}: Props) {
	const [isRecording, setIsRecording] = useState(false)
	const [tempCombo, setTempCombo] = useState<string | null>(null)
	const [chordFirstKey, setChordFirstKey] = useState<string | null>(null)
	const [internalConflict, setInternalConflict] = useState<string | null>(null)
	const buttonRef = useRef<HTMLButtonElement>(null)
	const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const pendingCommitRef = useRef<string | null>(null)

	const clearChordTimer = useCallback(() => {
		if (chordTimerRef.current) {
			clearTimeout(chordTimerRef.current)
			chordTimerRef.current = null
		}
	}, [])

	const commitCombo = useCallback(
		(combo: string) => {
			clearChordTimer()
			pendingCommitRef.current = combo
			const nextValue = Array.isArray(value) ? [combo, ...value.slice(1)] : combo
			const accepted = onChange(nextValue)
			if (accepted !== false) {
				setIsRecording(false)
				setTempCombo(null)
				setChordFirstKey(null)
				pendingCommitRef.current = null
			} else {
				setTempCombo(null)
				setChordFirstKey(null)
			}
		},
		[clearChordTimer, onChange, value]
	)

	useEffect(() => {
		return () => clearChordTimer()
	}, [clearChordTimer])

	useEffect(
		function () {
			if (!isRecording) return

			function handleKeyDown(e: KeyboardEvent) {
				e.preventDefault()
				e.stopPropagation()

				if (e.key === 'Escape') {
					clearChordTimer()
					setIsRecording(false)
					setTempCombo(null)
					setChordFirstKey(null)
					setInternalConflict(null)
					pendingCommitRef.current = null
					buttonRef.current?.focus()
					return
				}

				if (e.key === 'Enter' && chordFirstKey) {
					commitCombo(chordFirstKey)
					return
				}

				const token = eventToShortcutToken(e)
				if (!token) return

				setInternalConflict(null)

				const hasModifier = token.includes('+')

				// Completing a 2-key chord (e.g. `g` followed by `d`)
				if (chordFirstKey && !hasModifier) {
					commitCombo(`${chordFirstKey} ${token}`)
					return
				}

				// If a single unmodified letter/key is pressed, wait briefly for an optional chord second key
				if (!hasModifier && token.length === 1) {
					clearChordTimer()
					setChordFirstKey(token)
					setTempCombo(token)
					chordTimerRef.current = setTimeout(() => {
						commitCombo(token)
					}, CHORD_TIMEOUT_MS)
					return
				}

				clearChordTimer()
				setChordFirstKey(null)
				setTempCombo(token)
			}

			function handleKeyUp() {
				if (tempCombo && !chordFirstKey) {
					commitCombo(tempCombo)
				}
			}

			window.addEventListener('keydown', handleKeyDown, true)
			window.addEventListener('keyup', handleKeyUp, true)

			return function () {
				window.removeEventListener('keydown', handleKeyDown, true)
				window.removeEventListener('keyup', handleKeyUp, true)
			}
		},
		[isRecording, tempCombo, chordFirstKey, clearChordTimer, commitCombo]
	)

	useEffect(function () {
		function handleShortcutConflict(event: Event) {
			const detail = (event as CustomEvent<ShortcutConflictEventDetail>).detail
			if (!detail) return
			const target = pendingCommitRef.current
			if (!target) return

			const requested = detail.requestedCombo
			const requestedPrimary = Array.isArray(requested) ? requested[0] : requested
			if (requestedPrimary !== target) return

			setInternalConflict(detail.message)
		}

		window.addEventListener('dora-shortcut-conflict', handleShortcutConflict)
		return function () {
			window.removeEventListener('dora-shortcut-conflict', handleShortcutConflict)
		}
	}, [])

	// Handle clicking outside to cancel
	useEffect(
		function () {
			if (!isRecording) return

			function handleClickOutside(e: MouseEvent) {
				if (buttonRef.current && !buttonRef.current.contains(e.target as Node)) {
					clearChordTimer()
					setIsRecording(false)
					setTempCombo(null)
					setChordFirstKey(null)
					pendingCommitRef.current = null
				}
			}

			window.addEventListener('mousedown', handleClickOutside)
			return function () {
				window.removeEventListener('mousedown', handleClickOutside)
			}
		},
		[isRecording, clearChordTimer]
	)

	const displayValue = tempCombo
		? Array.isArray(value)
			? [tempCombo, ...value.slice(1)]
			: tempCombo
		: value
	const formatted = formatShortcutList(displayValue)
	const conflictMessage = conflict ?? internalConflict

	return (
		<div className='flex flex-col items-end gap-1'>
			<div className='flex items-center gap-1.5'>
				<Button
					ref={buttonRef}
					data-shortcut-recording={isRecording ? 'true' : undefined}
					aria-label={
						isRecording
							? `Recording shortcut for ${actionLabel}. Press Escape to cancel.`
							: `Edit shortcut for ${actionLabel}. Current shortcut: ${formatted}`
					}
					aria-pressed={isRecording}
					variant={
						isRecording ? 'destructive' : conflictMessage ? 'destructive' : 'outline'
					}
					size='sm'
					className={cn(
						'h-7 min-w-[120px] max-w-[260px] justify-between font-mono text-xs',
						isRecording && 'animate-pulse'
					)}
					onClick={function () {
						setInternalConflict(null)
						setChordFirstKey(null)
						setTempCombo(null)
						pendingCommitRef.current = null
						setIsRecording(true)
					}}
				>
					{isRecording ? (
						<span className='truncate'>
							{chordFirstKey
								? `${chordFirstKey.toUpperCase()} … next key`
								: 'Press keys…'}
						</span>
					) : (
						<span className='flex min-w-0 items-center gap-2'>
							<Keyboard className='h-3 w-3 shrink-0 text-muted-foreground' />
							<span className='truncate'>{formatted}</span>
						</span>
					)}
				</Button>

				{!isDefault && (
					<Button
						variant='ghost'
						size='icon'
						className='h-7 w-7'
						aria-label={`Reset shortcut for ${actionLabel} to default`}
						title='Reset to default'
						onClick={function () {
							setInternalConflict(null)
							pendingCommitRef.current = null
							onReset()
						}}
					>
						<RotateCcw className='h-3 w-3' />
					</Button>
				)}
			</div>

			{conflictMessage ? (
				<div className='max-w-[260px] text-right text-[10.5px] leading-tight text-destructive-text'>
					{conflictMessage}
				</div>
			) : null}
		</div>
	)
}
