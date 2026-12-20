import { ArrowUpRight } from 'lucide-react'
import { cn } from '@studio/shared/utils/cn'
import type { ForeignKeyRef } from '../../types'

type Props = {
	foreignKey: ForeignKeyRef
	cellValue: unknown
	isCellFocused?: boolean
	tabIndex?: number
	onNavigate: (
		referencedTable: string,
		referencedColumn: string,
		value: unknown,
		schema?: string
	) => void
}

export function FKNavigateIcon({
	foreignKey,
	cellValue,
	isCellFocused = false,
	tabIndex = 0,
	onNavigate
}: Props) {
	if (cellValue === null || cellValue === undefined) return null

	return (
		<button
			type='button'
			aria-label={`Navigate to ${foreignKey.referencedTable}`}
			data-cell-action='fk'
			tabIndex={tabIndex}
			onClick={(e) => {
				e.stopPropagation()
				onNavigate(
					foreignKey.referencedTable,
					foreignKey.referencedColumn,
					cellValue,
					foreignKey.referencedSchema
				)
			}}
			className={cn(
				'opacity-0 group-hover/cell:opacity-100 group-focus-within/cell:opacity-100 focus-visible:opacity-100 ml-1 shrink-0 rounded p-0.5 text-primary/60 hover:text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring transition-opacity',
				isCellFocused && 'opacity-100'
			)}
		>
			<ArrowUpRight className='h-3 w-3' aria-hidden='true' />
		</button>
	)
}
