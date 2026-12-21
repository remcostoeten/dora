import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useWorkspaceState } from '@studio/core/workspace-state'
import type { CellPosition } from '@studio/features/database-studio/components/data-grid/types'
import { useSelectionFollowsRows } from '@studio/features/database-studio/hooks/use-selection-follows-rows'

type Row = Record<string, unknown>
type Props = { table: string; rows?: Row[] }

const rows: Row[] = [{ id: 1 }, { id: 2 }, { id: 3 }]
const reordered: Row[] = [{ id: 3 }, { id: 1 }, { id: 2 }]

function renderSelection(initialProps: Props) {
	const onTargetsGone = vi.fn()
	const hook = renderHook(
		({ table, rows: shown }: Props) => {
			const [selectedRows, setSelectedRows] = useWorkspaceState(
				`${table}:rows`,
				() => new Set<number>()
			)
			const [selectedCells, setSelectedCells] = useWorkspaceState(
				`${table}:cells`,
				() => new Set<string>()
			)
			const [focusedCell, setFocusedCell] = useWorkspaceState<CellPosition | null>(
				`${table}:focus`,
				() => null
			)
			useSelectionFollowsRows({
				workspaceStateKey: table,
				rows: shown,
				primaryKeyColumn: 'id',
				rowsForActions: selectedRows,
				setSelectedRows,
				setSelectedCells,
				setFocusedCell,
				onTargetsGone
			})
			return { selectedRows, selectedCells, focusedCell, setSelectedRows, setFocusedCell }
		},
		{ initialProps }
	)
	return { ...hook, onTargetsGone }
}

describe('useSelectionFollowsRows', () => {
	it('keeps the selected and focused rows when a reload reorders them', () => {
		const { result, rerender, onTargetsGone } = renderSelection({ table: 'reorder', rows })
		act(() => {
			result.current.setSelectedRows(new Set([0]))
			result.current.setFocusedCell({ row: 1, col: 4 })
		})

		rerender({ table: 'reorder', rows: reordered })

		expect(result.current.selectedRows).toEqual(new Set([1]))
		expect(result.current.focusedCell).toEqual({ row: 2, col: 4 })
		expect(onTargetsGone).not.toHaveBeenCalled()
	})

	it('drops a selected row that is gone and reports it', () => {
		const { result, rerender, onTargetsGone } = renderSelection({ table: 'gone', rows })
		act(() => result.current.setSelectedRows(new Set([0, 1])))

		rerender({ table: 'gone', rows: [{ id: 1 }, { id: 3 }] })

		expect(result.current.selectedRows).toEqual(new Set([0]))
		expect(onTargetsGone).toHaveBeenCalledOnce()
	})

	it('still knows the selected rows after a visit to another table', () => {
		const { result, rerender } = renderSelection({ table: 'visited', rows })
		act(() => result.current.setSelectedRows(new Set([0])))

		rerender({ table: 'other', rows: [{ id: 1 }] })
		rerender({ table: 'visited' })
		rerender({ table: 'visited', rows: reordered })

		expect(result.current.selectedRows).toEqual(new Set([1]))
	})
})
