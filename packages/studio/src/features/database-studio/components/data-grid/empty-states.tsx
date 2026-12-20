import { Columns3, Plus, RotateCcw } from 'lucide-react'
import { EmptyState, type EmptyStateAction } from '@studio/shared/ui/empty-state'
import {
	IconStack,
	RecordIllustration,
	SearchIllustration
} from '@studio/shared/ui/empty-state-illustrations'

type NoColumnsStateProps = {
	message?: string
}

export function NoColumnsState({ message }: NoColumnsStateProps) {
	return (
		<EmptyState
			size='sm'
			headingLevel='h3'
			loop
			illustration={<IconStack icon={<Columns3 />} />}
			title='No columns found'
			description={
				message ??
				"This table doesn't have any columns defined yet, or the schema couldn't be loaded."
			}
		/>
	)
}

type NoRowsStateProps = {
	colSpan: number
	hasActiveFilters?: boolean
	onClearFilters?: () => void
	onAddRecord?: () => void
	isBeyondFirstPage?: boolean
	onGoToFirstPage?: () => void
}

export function NoRowsState({
	colSpan,
	hasActiveFilters = false,
	onClearFilters,
	onAddRecord,
	isBeyondFirstPage = false,
	onGoToFirstPage
}: NoRowsStateProps) {
	const isEmptyPage = isBeyondFirstPage && !hasActiveFilters
	const actions: EmptyStateAction[] = []
	if (isEmptyPage) {
		if (onGoToFirstPage) {
			actions.push({
				id: 'first-page',
				label: 'Go to first page',
				icon: <RotateCcw />,
				variant: 'secondary',
				onClick: onGoToFirstPage
			})
		}
	} else if (hasActiveFilters) {
		if (onClearFilters) {
			actions.push({
				id: 'clear-filters',
				label: 'Clear filters',
				icon: <RotateCcw />,
				variant: 'secondary',
				onClick: onClearFilters
			})
		}
	} else if (onAddRecord) {
		actions.push({
			id: 'add-record',
			label: 'Add record',
			icon: <Plus />,
			variant: 'secondary',
			onClick: onAddRecord
		})
	}

	return (
		<tr>
			<td colSpan={colSpan} className='h-[400px] border-b border-sidebar-border'>
				<EmptyState
					size='sm'
					headingLevel='h3'
					loop
					illustration={
						hasActiveFilters ? <SearchIllustration /> : <RecordIllustration />
					}
					title={
						isEmptyPage
							? 'No rows on this page'
							: hasActiveFilters
								? 'No matching rows'
								: 'This table is empty'
					}
					description={
						isEmptyPage
							? 'This page is past the last row of the table.'
							: hasActiveFilters
								? 'No rows match the active filters.'
								: 'There are no rows in this table yet.'
					}
					actions={actions}
				/>
			</td>
		</tr>
	)
}
