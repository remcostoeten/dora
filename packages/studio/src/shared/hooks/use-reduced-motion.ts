import { useEffect, useState } from 'react'
import { useOptionalSettings } from '@studio/core/settings/settings-store'

export const REDUCED_MOTION_MEDIA_QUERY = '(prefers-reduced-motion: reduce)'

export function getSystemReducedMotion(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
		return false
	}
	return window.matchMedia(REDUCED_MOTION_MEDIA_QUERY).matches
}

/**
 * Returns true when either Dora's "Reduce motion" setting OR the operating
 * system's `prefers-reduced-motion: reduce` preference is active.
 *
 * Safe to call outside `SettingsProvider` (falls back to the OS preference).
 */
export function useReducedMotionPreference(): boolean {
	const settingsContext = useOptionalSettings()
	const settingEnabled = settingsContext?.settings.reduceMotion ?? false
	const [systemEnabled, setSystemEnabled] = useState<boolean>(getSystemReducedMotion)

	useEffect(function watchSystemReducedMotion() {
		if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
			return
		}
		const mediaQuery = window.matchMedia(REDUCED_MOTION_MEDIA_QUERY)
		setSystemEnabled(mediaQuery.matches)

		function handleChange(event: MediaQueryListEvent) {
			setSystemEnabled(event.matches)
		}

		if (typeof mediaQuery.addEventListener === 'function') {
			mediaQuery.addEventListener('change', handleChange)
			return function cleanup() {
				mediaQuery.removeEventListener('change', handleChange)
			}
		}

		// Legacy Safari / WebKit fallback
		if (typeof mediaQuery.addListener === 'function') {
			mediaQuery.addListener(handleChange)
			return function cleanup() {
				mediaQuery.removeListener(handleChange)
			}
		}
	}, [])

	return settingEnabled || systemEnabled
}
