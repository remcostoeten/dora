import { useRef } from 'react'
import { useActiveScope, useEffectiveShortcuts, useShortcut } from '@studio/core/shortcuts'
import { useDialogStore } from './store-context'
import { kindOfSource } from './store'

const SCOPE = 'connection-dialog'
const PASTE_TIMEOUT_MS = 400

type Props = {
	target: HTMLElement
	onPasteText: (text: string) => void
}

/**
 * @name isTextField
 * @description Whether an event target takes typed text, so the browser's own
 * typing and pasting should keep working there.
 *
 * @example
 * if (isTextField(event.target)) return
 */
export function isTextField(target: EventTarget | null): boolean {
	return (
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		(target instanceof HTMLElement && target.isContentEditable)
	)
}

function isNativePaste(event: KeyboardEvent): boolean {
	return (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'v'
}

export function DialogShortcuts({ target, onPasteText }: Props) {
	const store = useDialogStore()
	const shortcuts = useEffectiveShortcuts()
	const catcherRef = useRef<HTMLTextAreaElement>(null)
	const previousFocusRef = useRef<Element | null>(null)
	const $ = useShortcut({ target, ignoreInputs: false })
	useActiveScope($, SCOPE)

	function isProviderFlow(): boolean {
		const { source, original } = store.getState()
		return kindOfSource(source, original) === 'provider'
	}

	function leavesEnterAlone(event: KeyboardEvent): boolean {
		if (isProviderFlow() || event.isComposing) return true
		if (event.target === target) return false
		return !(
			isTextField(event.target) &&
			event.target instanceof HTMLElement &&
			event.target.id.startsWith('cd-') &&
			event.target.id !== 'cd-omni'
		)
	}

	function restoreFocus() {
		if (document.activeElement !== catcherRef.current) return
		const previous = previousFocusRef.current
		if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
	}

	// Browsers hand over the clipboard without asking only when a text field is pasted
	// into, so a paste with the focus elsewhere goes through a hidden one.
	function catchPaste() {
		previousFocusRef.current = document.activeElement
		catcherRef.current?.focus({ preventScroll: true })
		window.setTimeout(restoreFocus, PASTE_TIMEOUT_MS)
	}

	$.bind(shortcuts.connectionPaste.combo)
		.in(SCOPE)
		.on(
			(event) => {
				if (isNativePaste(event)) {
					if (!isTextField(event.target)) catchPaste()
					return
				}
				event.preventDefault()
				navigator.clipboard
					.readText()
					.then(onPasteText)
					.catch(() => store.getState().showAlert("Dora can't read the clipboard."))
			},
			{
				preventDefault: false,
				stopPropagation: true,
				description: shortcuts.connectionPaste.description
			}
		)

	$.bind(shortcuts.connectionNextStep.combo)
		.in(SCOPE)
		.except(leavesEnterAlone)
		.on(
			(event) => {
				if (!event.repeat) void store.getState().advance()
			},
			{ stopPropagation: true, description: shortcuts.connectionNextStep.description }
		)

	$.bind(shortcuts.connectionTest.combo)
		.in(SCOPE)
		.on(
			(event) => {
				if (!event.repeat && !isProviderFlow()) void store.getState().runTest()
			},
			{ stopPropagation: true, description: shortcuts.connectionTest.description }
		)

	$.bind(shortcuts.connectionConnect.combo)
		.in(SCOPE)
		.on(
			(event) => {
				if (!event.repeat && !isProviderFlow()) void store.getState().connectNow()
			},
			{ stopPropagation: true, description: shortcuts.connectionConnect.description }
		)

	$.bind(shortcuts.save.combo)
		.in(SCOPE)
		.on(
			(event) => {
				if (!event.repeat && !isProviderFlow()) void store.getState().save()
			},
			{ stopPropagation: true, description: shortcuts.save.description }
		)

	return (
		<textarea
			ref={catcherRef}
			id='cd-paste'
			tabIndex={-1}
			aria-hidden='true'
			onPaste={() => window.setTimeout(restoreFocus)}
			className='sr-only'
		/>
	)
}
