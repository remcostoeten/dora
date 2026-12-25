import { create } from 'zustand'
import {
	readStorageItem,
	removeStorageItem,
	writeStorageItem
} from '@studio/shared/lib/safe-storage'

type DemoChange = 'changed' | 'reset'

export type UnsavedReason = 'blocked' | 'other-tab'

type DemoState = {
	changes: Record<string, DemoChange | undefined>
	/** Demos that run in memory, and why. */
	unsaved: Record<string, UnsavedReason | undefined>
}

const STORAGE_PREFIX = 'dora_demo_change:'

function readChange(connectionId: string): DemoChange | undefined {
	const stored = readStorageItem(STORAGE_PREFIX + connectionId)
	return stored === 'changed' || stored === 'reset' ? stored : undefined
}

export const useDemoState = create<DemoState>(() => ({ changes: {}, unsaved: {} }))

function setChange(connectionId: string, change: DemoChange | undefined) {
	if (change) writeStorageItem(STORAGE_PREFIX + connectionId, change, { label: 'demo changes' })
	else removeStorageItem(STORAGE_PREFIX + connectionId)
	useDemoState.setState(({ changes }) => ({ changes: { ...changes, [connectionId]: change } }))
}

/**
 * @name demoChangeOf
 * @description Tells whether the user changed a demo database, or asked to reset it. Known before Postgres starts.
 * @example
 * if (demoChangeOf('demo-hr-004') === 'changed') await openDemoDatabase('demo-hr-004')
 */
export function demoChangeOf(connectionId: string): DemoChange | undefined {
	return useDemoState.getState().changes[connectionId] ?? readChange(connectionId)
}

/**
 * @name markDemoChanged
 * @description Remembers that a stored demo database no longer holds just its sample data. A copy in memory does not count.
 * @example
 * markDemoChanged('demo-hr-004')
 */
export function markDemoChanged(connectionId: string) {
	if (useDemoState.getState().unsaved[connectionId]) return
	if (demoChangeOf(connectionId) !== 'changed') setChange(connectionId, 'changed')
}

/**
 * @name requestDemoReset
 * @description Has the demo database refilled with its sample data the next time it opens, which is after a reload.
 * @example
 * requestDemoReset('demo-hr-004')
 */
export function requestDemoReset(connectionId: string) {
	setChange(connectionId, 'reset')
}

/**
 * @name clearDemoChange
 * @description Forgets the changes of a demo database that holds its sample data again.
 * @example
 * clearDemoChange('demo-hr-004')
 */
export function clearDemoChange(connectionId: string) {
	setChange(connectionId, undefined)
}

/**
 * @name markDemoUnsaved
 * @description Records that a demo database runs in memory, so its changes do not survive a reload.
 * @example
 * markDemoUnsaved('demo-hr-004', 'other-tab')
 */
export function markDemoUnsaved(connectionId: string, reason: UnsavedReason) {
	useDemoState.setState(({ unsaved }) => ({ unsaved: { ...unsaved, [connectionId]: reason } }))
}
