import { Filter, RefreshCw } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { Spinner } from '@studio/shared/ui/spinner'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuCheckboxItem,
	DropdownMenuTrigger
} from '@studio/shared/ui/dropdown-menu'
import { Input } from '@studio/shared/ui/input'

type FilterState = {
	showTables: boolean
	showViews: boolean
	showMaterializedViews: boolean
}

type Props = {
	searchValue: string
	onSearchChange: (value: string) => void
	filters: FilterState
	onFiltersChange: (filters: FilterState) => void
	onRefresh: () => void
	isRefreshing?: boolean
}

export function TableSearch({
	searchValue,
	onSearchChange,
	filters,
	onFiltersChange,
	onRefresh,
	isRefreshing = false
}: Props) {
	return (
		<div className='flex items-center gap-1.5'>
			<div className='relative flex-1'>
				<Input
					placeholder='Search...'
					value={searchValue}
					onChange={(e) => onSearchChange(e.target.value)}
					className='h-8 bg-transparent border-sidebar-border/60 text-sm pl-3 pr-3 text-sidebar-foreground placeholder:text-muted-foreground/70 focus-visible:bg-focus'
				/>
			</div>

			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant='ghost'
						size='icon'
						aria-label='Filter tables'
						className='h-8 w-8 text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent shrink-0'
					>
						<Filter className='h-4 w-4' />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align='end' className='w-[200px]'>
					<DropdownMenuCheckboxItem
						checked={filters.showTables}
						onCheckedChange={(checked) =>
							onFiltersChange({ ...filters, showTables: checked })
						}
					>
						Show tables
					</DropdownMenuCheckboxItem>
					<DropdownMenuCheckboxItem
						checked={filters.showViews}
						onCheckedChange={(checked) =>
							onFiltersChange({ ...filters, showViews: checked })
						}
					>
						Show views
					</DropdownMenuCheckboxItem>
					<DropdownMenuCheckboxItem
						checked={filters.showMaterializedViews}
						onCheckedChange={(checked) =>
							onFiltersChange({ ...filters, showMaterializedViews: checked })
						}
					>
						Show materialized views
					</DropdownMenuCheckboxItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<Button
				variant='ghost'
				size='icon'
				className='h-8 w-8 text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent shrink-0'
				onClick={onRefresh}
				disabled={isRefreshing}
				aria-label='Refresh tables'
			>
				{isRefreshing ? <Spinner className='h-4 w-4' /> : <RefreshCw className='h-4 w-4' />}
			</Button>
		</div>
	)
}

export type { FilterState }
