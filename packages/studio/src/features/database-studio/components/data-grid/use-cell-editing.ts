import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type React from 'react'
import { ColumnDefinition } from '../../types'
import { planFillSelection } from './grid-edits'
import { getCellKey } from './selection'
import { CellPosition, EditingCell } from './types'
import type { FollowRow } from '../../utils/follow-rows'
import { areValuesEqual } from '@studio/shared/utils/value-equality'

export function valueToEditString(value: unknown): string {
	if (value === null || value === undefined) return ''
	if (typeof value === 'object') return JSON.stringify(value, null, 2)
	return String(value)
}

/**
 * @name hasLineBreak
 * @description Whether a text spans several lines. Single-line inputs drop
 * line breaks, so such a text has to be edited in a textarea.
 *
 * @example
 * hasLineBreak('one\ntwo') // true
 */
export function hasLineBreak(text: string): boolean {
	return /[\r\n]/.test(text)
}

/**
 * @name keepLineBreaks
 * @description Gives text from a textarea the line break style of the original
 * value, because a textarea turns every line break into \n. An original that
 * mixes styles has no single style to restore, so the text is left as it is.
 *
 * @example
 * keepLineBreaks('one\ntwo!', 'one\r\ntwo') // 'one\r\ntwo!'
 */
export function keepLineBreaks(text: string, original: string): string {
	const styles = new Set(original.match(/\r\n|\r|\n/g))
	const [style] = styles
	return styles.size === 1 ? text.replace(/\r\n|\r|\n/g, style) : text
}

export type ActiveCellEdit = EditingCell & {
	isMultiline: boolean
}

export type EditInput = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

type UseCellEditingArgs = {
	columns: ColumnDefinition[]
	gridRef: React.RefObject<HTMLTableElement>
	onBatchCellEdit?: (rowIndexes: number[], columnName: string, newValue: unknown) => void
	onCellEdit?: (rowIndex: number, columnName: string, newValue: unknown) => void
	readOnlyReason?: string | null
	onReadOnlyAttempt?: (reason: string) => void
	/** Called with a message when a reload takes away the row that is being edited. */
	onEditLost?: (message: string) => void
	rows: Record<string, unknown>[]
	selectedCellsSet: Set<string>
	setAnchorCell: (cell: CellPosition | null) => void
	setFocusedCell: (cell: CellPosition | null) => void
	updateCellSelection: (cells: Set<string>) => void
}

export function useCellEditing({
	columns,
	gridRef,
	onBatchCellEdit,
	onCellEdit,
	readOnlyReason,
	onReadOnlyAttempt,
	onEditLost,
	rows,
	selectedCellsSet,
	setAnchorCell,
	setFocusedCell,
	updateCellSelection
}: UseCellEditingArgs) {
	const [editingCell, setEditingCell] = useState<ActiveCellEdit | null>(null)
	const [editValue, setEditValue] = useState<string>('')
	const editInputRef = useRef<EditInput | null>(null)
	const editValueRef = useRef(editValue)
	editValueRef.current = editValue
	const originalEditValueRef = useRef<string>('')
	const editingCellRef = useRef(editingCell)
	editingCellRef.current = editingCell
	const selectedCellsRef = useRef(selectedCellsSet)
	selectedCellsRef.current = selectedCellsSet
	const skipNextBlurSaveRef = useRef(false)
	// True for a short window right after the editor mounts. A blur that fires
	// in this window is a spurious focus-steal (Radix context-menu close
	// restoring focus to the trigger, a JsonCell button unmounting, etc.), not
	// the user clicking away — so we re-focus instead of tearing the editor down.
	const justOpenedRef = useRef(false)
	// How the editor should treat the seeded text once it focuses:
	// 'all' selects everything (Enter/F2/double-click/Tab — overwrite-on-type),
	// 'end' leaves the caret at the end (type-to-edit — the first keystroke is
	// kept and subsequent keystrokes append),
	// a range puts the caret back after the editor moved along with its row.
	const editSelectModeRef = useRef<'all' | 'end' | { start: number; end: number }>('all')
	const isAwaitingInputRef = useRef(false)
	const justOpenedTimerRef = useRef<number>()

	const refocusGrid = useCallback(
		function () {
			requestAnimationFrame(function () {
				gridRef.current?.focus()
			})
		},
		[gridRef]
	)

	const handleCellDoubleClick = useCallback(
		function (rowIndex: number, columnName: string, currentValue: unknown) {
			if (readOnlyReason) {
				onReadOnlyAttempt?.(readOnlyReason)
				return
			}
			if (!onCellEdit) return
			const originalValue = valueToEditString(currentValue)
			const nextEditingCell = {
				rowIndex,
				columnName,
				isMultiline: hasLineBreak(originalValue)
			}
			editingCellRef.current = nextEditingCell
			editSelectModeRef.current = 'all'
			setEditingCell(nextEditingCell)
			originalEditValueRef.current = originalValue
			setEditValue(originalValue)
		},
		[onCellEdit, onReadOnlyAttempt, readOnlyReason]
	)

	// Start editing by typing a character into a focused cell. The typed char
	// seeds the editor and the caret sits after it, so nothing is dropped and
	// further typing appends (vs. select-all which would overwrite the seed).
	const startTypeEdit = useCallback(
		function (rowIndex: number, columnName: string, currentValue: unknown, char: string) {
			if (readOnlyReason) {
				onReadOnlyAttempt?.(readOnlyReason)
				return
			}
			if (!onCellEdit) return
			const nextEditingCell = { rowIndex, columnName, isMultiline: false }
			editingCellRef.current = nextEditingCell
			editSelectModeRef.current = 'end'
			originalEditValueRef.current = valueToEditString(currentValue)
			setEditingCell(nextEditingCell)
			setEditValue(char)
		},
		[onCellEdit, onReadOnlyAttempt, readOnlyReason]
	)

	const commitEdit = useCallback(
		function ({ clear, refocus, fill }: { clear: boolean; refocus: boolean; fill?: boolean }) {
			const cell = editingCellRef.current
			const value = keepLineBreaks(editValueRef.current, originalEditValueRef.current)
			if (fill && cell && onBatchCellEdit && selectedCellsRef.current.size > 1) {
				const editedCol = columns.findIndex((column) => column.name === cell.columnName)
				const targets = new Set(selectedCellsRef.current)
				targets.add(getCellKey(cell.rowIndex, editedCol))
				for (const target of planFillSelection(targets, columns)) {
					onBatchCellEdit(target.rowIndexes, target.columnName, value)
				}
				editingCellRef.current = null
				setEditingCell(null)
				setEditValue('')
				originalEditValueRef.current = ''
				if (refocus) refocusGrid()
				return
			}
			if (!cell || areValuesEqual(value, originalEditValueRef.current)) {
				if (clear) {
					editingCellRef.current = null
					setEditingCell(null)
					setEditValue('')
					originalEditValueRef.current = ''
					if (refocus) {
						refocusGrid()
					}
				}
				return
			}
			if (cell && onCellEdit) {
				onCellEdit(cell.rowIndex, cell.columnName, value)
			}

			if (!clear) return

			editingCellRef.current = null
			setEditingCell(null)
			setEditValue('')
			originalEditValueRef.current = ''
			if (refocus) {
				refocusGrid()
			}
		},
		[columns, onBatchCellEdit, onCellEdit, refocusGrid]
	)

	// Explicit commit — Enter key, or clicking another cell. Always saves.
	const handleSaveEdit = useCallback(
		function () {
			commitEdit({ clear: true, refocus: true })
		},
		[commitEdit]
	)

	// Picking a value from a dropdown editor is a deliberate commit: seed the
	// value ref synchronously (state updates are async, commitEdit reads the
	// ref) and save immediately so a single click both selects and persists.
	const handleSelectCommit = useCallback(
		function (value: string) {
			editValueRef.current = value
			commitEdit({ clear: true, refocus: true })
		},
		[commitEdit]
	)

	// Blur commit. Distinct from handleSaveEdit because a blur can be spurious:
	// fired by a focus-steal in the moment the editor opens rather than by the
	// user leaving the cell. In that case keep editing and grab focus back.
	const handleEditBlur = useCallback(
		function () {
			if (skipNextBlurSaveRef.current) {
				skipNextBlurSaveRef.current = false
				return
			}
			if (justOpenedRef.current) {
				requestAnimationFrame(function () {
					editInputRef.current?.focus()
				})
				return
			}
			commitEdit({ clear: true, refocus: true })
		},
		[commitEdit]
	)

	const handleCancelEdit = useCallback(
		function () {
			editingCellRef.current = null
			setEditingCell(null)
			setEditValue('')
			originalEditValueRef.current = ''
			refocusGrid()
		},
		[refocusGrid]
	)

	const handleSaveEditAndMove = useCallback(
		function (direction: 'next' | 'prev') {
			const cell = editingCellRef.current
			if (!cell) return

			commitEdit({ clear: false, refocus: false })

			skipNextBlurSaveRef.current = true

			const colIndex = columns.findIndex(function (c) {
				return c.name === cell.columnName
			})
			const maxCol = columns.length - 1
			const maxRow = rows.length - 1
			let nextRow = cell.rowIndex
			let nextCol = colIndex

			if (direction === 'next') {
				if (colIndex < maxCol) {
					nextCol = colIndex + 1
				} else if (cell.rowIndex < maxRow) {
					nextRow = cell.rowIndex + 1
					nextCol = 0
				}
			} else if (colIndex > 0) {
				nextCol = colIndex - 1
			} else if (cell.rowIndex > 0) {
				nextRow = cell.rowIndex - 1
				nextCol = maxCol
			}

			const newPos = { row: nextRow, col: nextCol }
			const nextValue = valueToEditString(rows[nextRow][columns[nextCol].name])
			const nextEditingCell = {
				rowIndex: nextRow,
				columnName: columns[nextCol].name,
				isMultiline: hasLineBreak(nextValue)
			}
			setFocusedCell(newPos)
			setAnchorCell(newPos)
			updateCellSelection(new Set([getCellKey(nextRow, nextCol)]))
			editingCellRef.current = nextEditingCell
			editSelectModeRef.current = 'all'
			setEditingCell(nextEditingCell)
			originalEditValueRef.current = nextValue
			setEditValue(nextValue)
		},
		[columns, commitEdit, rows, setAnchorCell, setFocusedCell, updateCellSelection]
	)

	const handleEditKeyDown = useCallback(
		function (e: React.KeyboardEvent) {
			const hasCommandModifier = e.ctrlKey || e.metaKey || e.altKey
			if (e.key === 'Enter' && !hasCommandModifier) {
				if (e.shiftKey && editingCellRef.current?.isMultiline) return
				e.preventDefault()
				handleSaveEdit()
			} else if (e.key === 'Escape') {
				e.preventDefault()
				handleCancelEdit()
			} else if (e.key === 'Tab') {
				e.preventDefault()
				handleSaveEditAndMove(e.shiftKey ? 'prev' : 'next')
			}
		},
		[handleCancelEdit, handleSaveEdit, handleSaveEditAndMove]
	)

	const focusInput = useCallback(function (input: EditInput) {
		isAwaitingInputRef.current = false
		input.focus()
		// Caret/selection seeding only applies to the free-text editors;
		// a dropdown editor (HTMLSelectElement) has neither.
		if (!(input instanceof HTMLSelectElement)) {
			const mode = editSelectModeRef.current
			if (mode === 'all') {
				input.select()
			} else {
				const end = input.value.length
				const range = mode === 'end' ? { start: end, end } : mode
				input.setSelectionRange(range.start, range.end)
			}
		}
		justOpenedRef.current = true
		window.clearTimeout(justOpenedTimerRef.current)
		justOpenedTimerRef.current = window.setTimeout(function () {
			justOpenedRef.current = false
		}, 250)
	}, [])

	/** A row that moved out of view mounts its editor only after the grid has scrolled to it. */
	const attachEditInput = useCallback(
		function (input: EditInput | null) {
			editInputRef.current = input
			if (input && isAwaitingInputRef.current) focusInput(input)
		},
		[focusInput]
	)

	// Focus synchronously after the editor mounts (useLayoutEffect, not a
	// setTimeout) so the keystrokes immediately following a type-to-edit are
	// never dropped into the void.
	useLayoutEffect(
		function focusEditInput() {
			isAwaitingInputRef.current = false
			if (!editingCell) return
			skipNextBlurSaveRef.current = false
			if (editInputRef.current) focusInput(editInputRef.current)
			else isAwaitingInputRef.current = true
			return function () {
				window.clearTimeout(justOpenedTimerRef.current)
			}
		},
		[editingCell, focusInput]
	)

	const closeEditor = useCallback(function () {
		skipNextBlurSaveRef.current = true
		editingCellRef.current = null
		setEditingCell(null)
		setEditValue('')
		originalEditValueRef.current = ''
	}, [])

	const followEditedRow = useCallback(
		function (follow: FollowRow) {
			const cell = editingCellRef.current
			if (!cell) return
			const rowIndex = follow(cell.rowIndex)
			if (rowIndex === cell.rowIndex) return
			if (rowIndex === null) {
				const isEdited = editValueRef.current !== originalEditValueRef.current
				closeEditor()
				// Another row has this place now, so the next key must not act on it.
				setFocusedCell(null)
				updateCellSelection(new Set())
				refocusGrid()
				if (isEdited) {
					onEditLost?.(
						'The row you were editing is no longer shown, so nothing was saved.'
					)
				}
				return
			}
			const input = editInputRef.current
			const hasCaret = input && !(input instanceof HTMLSelectElement)
			editSelectModeRef.current = hasCaret
				? { start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 }
				: 'end'
			skipNextBlurSaveRef.current = true
			const movedCell = { ...cell, rowIndex }
			editingCellRef.current = movedCell
			setEditingCell(movedCell)
		},
		[closeEditor, onEditLost, refocusGrid, setFocusedCell, updateCellSelection]
	)

	const commitFillSelection = useCallback(
		function () {
			commitEdit({ clear: true, refocus: true, fill: true })
		},
		[commitEdit]
	)

	return {
		editingCell,
		setEditingCell,
		commitFillSelection,
		editValue,
		setEditValue,
		attachEditInput,
		closeEditor,
		followEditedRow,
		handleCellDoubleClick,
		startTypeEdit,
		handleSaveEdit,
		handleSelectCommit,
		handleEditBlur,
		handleEditKeyDown
	}
}
