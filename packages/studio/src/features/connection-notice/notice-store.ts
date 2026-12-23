import { create } from 'zustand'
import { noop } from '@studio/shared/utils/noop'
import { NOTICE_MODES, type NoticeMode } from './notice-mode'

const STORAGE_KEY = 'dora_demo_notice_dismissed_v2'
const ALL_FOLDED = 'true'

type NoticeState = {
	folded: NoticeMode[]
	movesFocus: boolean
}

/**
 * @name parseFolded
 * @description Reads the folded notices from session storage. The value 'true' folds all of them, which recorders and smoke tests rely on.
 * @example
 * parseFolded('demo,sample')
 */
export function parseFolded(stored: string | null): NoticeMode[] {
	if (stored === ALL_FOLDED) return NOTICE_MODES
	const names = stored?.split(',') ?? []
	return NOTICE_MODES.filter((mode) => names.includes(mode))
}

function readFolded(): NoticeMode[] {
	try {
		return parseFolded(window.sessionStorage.getItem(STORAGE_KEY))
	} catch {
		return []
	}
}

export const useNoticeStore = create<NoticeState>(() => ({
	folded: readFolded(),
	movesFocus: false
}))

/**
 * @name setNoticeFolded
 * @description Folds or unfolds the notice for one kind of database, for this tab session.
 * @example
 * setNoticeFolded('demo', true)
 */
export function setNoticeFolded(mode: NoticeMode, isFolded: boolean) {
	const others = useNoticeStore.getState().folded.filter((item) => item !== mode)
	const folded = isFolded ? [...others, mode] : others
	useNoticeStore.setState({ folded, movesFocus: true })
	try {
		window.sessionStorage.setItem(STORAGE_KEY, folded.join(','))
	} catch {
		noop()
	}
}

/**
 * @name takeNoticeFocus
 * @description Moves focus to the button that replaces the one just pressed, in the visible view only.
 * @example
 * <button ref={takeNoticeFocus} />
 */
export function takeNoticeFocus(button: HTMLButtonElement | null) {
	if (!button || !useNoticeStore.getState().movesFocus || button.closest('[inert]')) return
	useNoticeStore.setState({ movesFocus: false })
	button.focus({ preventScroll: true })
}
