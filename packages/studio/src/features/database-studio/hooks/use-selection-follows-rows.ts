import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { readWorkspaceState, writeWorkspaceState } from '@studio/core/workspace-state'
import type { CellPosition } from '../components/data-grid/types'
import {
	followCell,
	followCellSelection,
	followRows,
	followRowSelection
} from '../utils/follow-rows'

type Row = Record<string, unknown>

type Args = {
	workspaceStateKey: string
	rows: Row[] | undefined
	primaryKeyColumn: string | undefined
	/** The rows a delete or bulk action would act on. */
	rowsForActions: Set<number>
	setSelectedRows: Dispatch<SetStateAction<Set<number>>>
	setSelectedCells: Dispatch<SetStateAction<Set<string>>>
	setFocusedCell: Dispatch<SetStateAction<CellPosition | null>>
	/** Called when at least one of those rows is no longer shown. */
	onTargetsGone: () => void
}

/**
 * @name useSelectionFollowsRows
 * @description Keeps the selection and the focused cell on their rows when the rows move. The rows they belong to are remembered per table, so a selection is still right after visiting another table.
 * @example
 * useSelectionFollowsRows({ workspaceStateKey, rows: tableData?.rows, primaryKeyColumn, ...selection })
 */
export function useSelectionFollowsRows(args: Args) {
	const latestRef = useRef(args)
	latestRef.current = args
	const { workspaceStateKey, rows, primaryKeyColumn } = args

	useLayoutEffect(
		function followMovedRows() {
			if (!rows) return
			const followedRowsKey = `${workspaceStateKey}:followed-rows`
			const before = readWorkspaceState<Row[] | null>(followedRowsKey, null)
			writeWorkspaceState(followedRowsKey, rows)
			const follow = before && primaryKeyColumn && followRows(before, rows, primaryKeyColumn)
			if (!follow) return

			const { rowsForActions, setSelectedRows, setSelectedCells, setFocusedCell } =
				latestRef.current
			const isTargetGone = Array.from(rowsForActions).some((index) => follow(index) === null)
			if (isTargetGone) latestRef.current.onTargetsGone()
			setSelectedRows((selected) => followRowSelection(selected, follow))
			setSelectedCells((selected) => followCellSelection(selected, follow))
			// A row that is gone leaves the focus in its place, so the arrow keys go on from there.
			setFocusedCell((cell) => followCell(cell, follow) ?? cell)
		},
		[primaryKeyColumn, rows, workspaceStateKey]
	)
}
