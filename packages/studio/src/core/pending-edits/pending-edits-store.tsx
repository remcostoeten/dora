import { useState, useCallback, useEffect, useMemo, type ReactNode } from 'react'

import {
	createEditKey,
	dropEdits as dropStagedEdits,
	redoStaged,
	revertEdits as revertStagedEdits,
	settleEdits as settleStagedEdits,
	stageEdits,
	undoStaged,
	type PendingEdit,
	type StagedEntry,
	type StagedState
} from './staged-history'

export { createEditKey, type PendingEdit }

type PendingEditsContextValue = {
	isDryEditMode: boolean
	setDryEditMode: (enabled: boolean) => void
	pendingEdits: Map<string, PendingEdit>
	addEdit: (tableId: string, edit: PendingEdit) => void
	addEdits: (tableId: string, edits: PendingEdit[]) => void
	/** Takes the edits the database accepted out of the buffer. */
	settleEdits: (tableId: string, applied: PendingEdit[]) => void
	revertEdits: (tableId: string, keys: string[]) => void
	clearEdits: (tableId?: string) => void
	undoStagedEdit: (tableId: string) => StagedEntry | null
	redoStagedEdit: (tableId: string) => StagedEntry | null
	getEditsForTable: (tableId: string) => PendingEdit[]
	getEditCount: (tableId?: string) => number
	hasEdits: (tableId?: string) => boolean
}

type Props = {
	children: ReactNode
}

export function PendingEditsProvider({ children }: Props) {
	return children
}

type ConnectionEditState = StagedState & {
	isDryEditMode: boolean
}

const connectionEditStates = new Map<string, ConnectionEditState>()
const connectionEditListeners = new Map<string, Set<() => void>>()

let defaultDryEditMode = false

export function setDefaultDryEditMode(enabled: boolean): void {
	if (defaultDryEditMode === enabled) return
	defaultDryEditMode = enabled
	connectionEditListeners.forEach((listeners, connectionId) => {
		if (!connectionEditStates.has(connectionId)) {
			listeners.forEach((listener) => listener())
		}
	})
}

function createEmptyEditState(): ConnectionEditState {
	return {
		isDryEditMode: defaultDryEditMode,
		pendingEdits: new Map(),
		undoStack: [],
		redoStack: []
	}
}

function getConnectionEditState(connectionId: string): ConnectionEditState {
	return connectionEditStates.get(connectionId) ?? createEmptyEditState()
}

/**
 * @name countStagedEdits
 * @description Counts the staged edits of every connection. They live in memory
 * only, so anything that reloads the window loses them.
 *
 * @example
 * if (countStagedEdits() > 0) askBeforeReload()
 */
export function countStagedEdits(): number {
	let count = 0
	for (const state of connectionEditStates.values()) count += state.pendingEdits.size
	return count
}

function updateConnectionEditState(
	connectionId: string,
	update: (state: ConnectionEditState) => ConnectionEditState
): void {
	connectionEditStates.set(connectionId, update(getConnectionEditState(connectionId)))
	connectionEditListeners.get(connectionId)?.forEach((listener) => listener())
}

function subscribeToConnectionEdits(connectionId: string, listener: () => void): () => void {
	const listeners = connectionEditListeners.get(connectionId) ?? new Set()
	listeners.add(listener)
	connectionEditListeners.set(connectionId, listeners)
	return () => {
		listeners.delete(listener)
		if (listeners.size === 0) connectionEditListeners.delete(connectionId)
	}
}

export function usePendingEdits(connectionId = ''): PendingEditsContextValue {
	const [, setVersion] = useState(0)
	const state = getConnectionEditState(connectionId)

	useEffect(() => {
		return subscribeToConnectionEdits(connectionId, () => {
			setVersion((version) => version + 1)
		})
	}, [connectionId])

	const setDryEditMode = useCallback(
		(enabled: boolean) => {
			updateConnectionEditState(connectionId, (current) => {
				return { ...current, isDryEditMode: enabled }
			})
		},
		[connectionId]
	)

	const addEdits = useCallback(
		(tableId: string, edits: PendingEdit[]) => {
			updateConnectionEditState(connectionId, (current) => {
				return { ...current, ...stageEdits(current, tableId, edits) }
			})
		},
		[connectionId]
	)

	const addEdit = useCallback(
		(tableId: string, edit: PendingEdit) => addEdits(tableId, [edit]),
		[addEdits]
	)

	const revertEdits = useCallback(
		(tableId: string, keys: string[]) => {
			updateConnectionEditState(connectionId, (current) => {
				return { ...current, ...revertStagedEdits(current, tableId, keys) }
			})
		},
		[connectionId]
	)

	const settleEdits = useCallback(
		(tableId: string, applied: PendingEdit[]) => {
			updateConnectionEditState(connectionId, (current) => {
				return { ...current, ...settleStagedEdits(current, tableId, applied) }
			})
		},
		[connectionId]
	)

	const clearEdits = useCallback(
		(tableId?: string) => {
			updateConnectionEditState(connectionId, (current) => {
				return { ...current, ...dropStagedEdits(current, tableId) }
			})
		},
		[connectionId]
	)

	const undoStagedEdit = useCallback(
		(tableId: string) => {
			const step = undoStaged(getConnectionEditState(connectionId), tableId)
			if (!step.entry) return null
			updateConnectionEditState(connectionId, (current) => ({ ...current, ...step.state }))
			return step.entry
		},
		[connectionId]
	)

	const redoStagedEdit = useCallback(
		(tableId: string) => {
			const step = redoStaged(getConnectionEditState(connectionId), tableId)
			if (!step.entry) return null
			updateConnectionEditState(connectionId, (current) => ({ ...current, ...step.state }))
			return step.entry
		},
		[connectionId]
	)

	const getEditsForTable = useCallback(
		(tableId: string): PendingEdit[] => {
			const edits: PendingEdit[] = []
			// Read live, so a caller that awaited a save sees what was staged meanwhile.
			for (const [key, edit] of getConnectionEditState(connectionId).pendingEdits) {
				if (key.startsWith(tableId + ':')) {
					edits.push(edit)
				}
			}
			return edits
		},
		[connectionId, state.pendingEdits]
	)

	const getEditCount = useCallback(
		(tableId?: string): number => {
			if (tableId) {
				let count = 0
				for (const key of state.pendingEdits.keys()) {
					if (key.startsWith(tableId + ':')) {
						count++
					}
				}
				return count
			}
			return state.pendingEdits.size
		},
		[state.pendingEdits]
	)

	const hasEdits = useCallback(
		(tableId?: string): boolean => {
			return getEditCount(tableId) > 0
		},
		[getEditCount]
	)

	const value: PendingEditsContextValue = useMemo(
		() => ({
			isDryEditMode: state.isDryEditMode,
			setDryEditMode,
			pendingEdits: state.pendingEdits,
			addEdit,
			addEdits,
			settleEdits,
			revertEdits,
			clearEdits,
			undoStagedEdit,
			redoStagedEdit,
			getEditsForTable,
			getEditCount,
			hasEdits
		}),
		[
			state.isDryEditMode,
			state.pendingEdits,
			addEdit,
			addEdits,
			settleEdits,
			revertEdits,
			clearEdits,
			undoStagedEdit,
			redoStagedEdit,
			getEditsForTable,
			getEditCount,
			hasEdits
		]
	)

	return value
}
