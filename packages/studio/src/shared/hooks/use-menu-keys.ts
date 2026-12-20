import { useCallback, useRef, type KeyboardEvent } from 'react'

const SEQUENCE_TIMEOUT_MS = 1000

/**
 * @name useMenuKeys
 * @description Runs the item of an open menu whose `data-menu-key` matches the
 * typed letters, such as `v`, or `dt` for D followed by T. Pass the result to
 * the menu content. Letters typed in a submenu do not reach the parent menu.
 *
 * @example
 * const onMenuKeyDown = useMenuKeys()
 * <ContextMenuContent onKeyDown={onMenuKeyDown}>
 *   <ContextMenuItem data-menu-key='v'>View table</ContextMenuItem>
 * </ContextMenuContent>
 */
export function useMenuKeys() {
	const typed = useRef({ keys: '', at: 0 })

	return useCallback((event: KeyboardEvent<HTMLElement>) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return
		const menu = event.currentTarget
		if ((event.target as HTMLElement).closest('[role="menu"]') !== menu) return

		const items = Array.from(
			menu.querySelectorAll<HTMLElement>('[data-menu-key]:not([data-disabled])')
		)
		const key = event.key.toLowerCase()
		const now = performance.now()
		const pending = now - typed.current.at < SEQUENCE_TIMEOUT_MS ? typed.current.keys : ''
		const keys = [pending + key, key].find((candidate) =>
			items.some((item) => item.dataset.menuKey?.startsWith(candidate))
		)
		typed.current = { keys: '', at: 0 }
		if (!keys) return

		event.preventDefault()
		event.stopPropagation()
		const match = items.find((item) => item.dataset.menuKey === keys)
		if (match) {
			if (!event.repeat) match.click()
			return
		}
		typed.current = { keys, at: now }
	}, [])
}
