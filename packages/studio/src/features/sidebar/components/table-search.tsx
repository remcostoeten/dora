import { RefreshCw } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { Spinner } from '@studio/shared/ui/spinner'
import { Input } from '@studio/shared/ui/input'

type Props = {
	searchValue: string
	onSearchChange: (value: string) => void
	onRefresh: () => void
	isRefreshing?: boolean
}

export function TableSearch({
	searchValue,
	onSearchChange,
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
