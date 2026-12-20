import { AlertCircle, Check, ChevronLeft, ChevronRight, Clock, Loader2, Lock } from 'lucide-react'
import { memo, useState, useEffect, useRef } from 'react'
import { Button } from '@studio/shared/ui/button'
import { NumberInput } from '@studio/shared/ui/number-input'
import { PaginationState } from '../types'
import type { StatusBarEditState } from '../utils/edit-readiness'
import { LiveMonitorStatus } from './live-monitor-controls'

type Props = {
	pagination: PaginationState
	onPaginationChange: (pagination: PaginationState) => void
	rowCount: number
	totalCount: number
	executionTime: number
	showLiveMonitor?: boolean
	isPending?: boolean
	readOnlyReason?: string | null
	editStatus?: StatusBarEditState
}

export const BottomStatusBar = memo(function BottomStatusBar({
	pagination,
	onPaginationChange,
	rowCount,
	totalCount,
	executionTime,
	showLiveMonitor,
	isPending = false,
	readOnlyReason = null,
	editStatus
}: Props) {
	const [limitInput, setLimitInput] = useState(String(pagination.limit))
	const [offsetInput, setOffsetInput] = useState(String(pagination.offset))
	const [syncedPagination, setSyncedPagination] = useState(pagination)
	if (syncedPagination !== pagination) {
		setSyncedPagination(pagination)
		setLimitInput(String(pagination.limit))
		setOffsetInput(String(pagination.offset))
	}

	const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	useEffect(function clearPendingCommit() {
		return () => {
			if (commitTimerRef.current) clearTimeout(commitTimerRef.current)
		}
	}, [])

	function scheduleCommit(next: PaginationState) {
		if (commitTimerRef.current) clearTimeout(commitTimerRef.current)
		commitTimerRef.current = setTimeout(() => onPaginationChange(next), 350)
	}

	function handleLimitChange(value: string) {
		setLimitInput(value)
		const num = parseInt(value, 10)
		if (!isNaN(num) && num > 0) {
			scheduleCommit({ ...pagination, limit: num })
		}
	}

	function handleOffsetChange(value: string) {
		setOffsetInput(value)
		const num = parseInt(value, 10)
		if (!isNaN(num) && num >= 0) {
			scheduleCommit({ ...pagination, offset: num })
		}
	}

	function handleNextPage() {
		if (commitTimerRef.current) clearTimeout(commitTimerRef.current)
		onPaginationChange({ ...pagination, offset: pagination.offset + pagination.limit })
	}

	function handlePrevPage() {
		if (commitTimerRef.current) clearTimeout(commitTimerRef.current)
		const newOffset = Math.max(0, pagination.offset - pagination.limit)
		onPaginationChange({ ...pagination, offset: newOffset })
	}

	const currentPage = Math.floor(pagination.offset / pagination.limit) + 1
	const totalPages = Math.ceil(totalCount / pagination.limit)
	const startRow = pagination.offset + 1
	const endRow = Math.min(pagination.offset + rowCount, totalCount)

	return (
		<div className='@container flex items-center justify-between gap-3 whitespace-nowrap h-10 px-3 bg-sidebar border-t border-sidebar-border shrink-0'>
			<div className='flex min-w-0 items-center gap-3 overflow-hidden text-xs text-muted-foreground'>
				<div className='flex items-center gap-1.5'>
					<Clock className='h-3.5 w-3.5' />
					<span>{isPending ? '…' : `${executionTime}ms`}</span>
				</div>
				{showLiveMonitor && <LiveMonitorStatus />}
				<div className='h-3 w-px bg-sidebar-border' />
				<span className='min-w-0 truncate'>
					{isPending ? (
						'Loading rows'
					) : totalCount === 0 ? (
						'No rows'
					) : (
						<>
							<span className='hidden @3xl:inline'>Showing </span>
							{startRow}-{endRow} of {totalCount.toLocaleString()} rows
						</>
					)}
				</span>
				{!isPending && readOnlyReason && (
					<>
						<div className='h-3 w-px bg-sidebar-border shrink-0' />
						<span
							data-testid='status-readonly-reason'
							title={readOnlyReason}
							className='flex min-w-0 items-center gap-1.5 truncate text-muted-foreground'
						>
							<Lock className='h-3 w-3 shrink-0' aria-hidden='true' />
							<span className='truncate'>{readOnlyReason}</span>
						</span>
					</>
				)}
				{!isPending && !readOnlyReason && editStatus && editStatus.state !== 'idle' && (
					<>
						<div className='h-3 w-px bg-sidebar-border shrink-0' />
						<span
							role='status'
							aria-live='polite'
							data-testid='status-edit-state'
							title={editStatus.state === 'failed' ? editStatus.message : undefined}
							className={
								editStatus.state === 'failed'
									? 'flex shrink-0 items-center gap-1.5 text-destructive font-medium'
									: editStatus.state === 'staged'
										? 'flex shrink-0 items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium'
										: editStatus.state === 'saved'
											? 'flex shrink-0 items-center gap-1.5 text-emerald-600 dark:text-emerald-400'
											: 'flex shrink-0 items-center gap-1.5 text-foreground'
							}
						>
							{editStatus.state === 'saving' && (
								<>
									<Loader2
										className='h-3 w-3 shrink-0 animate-spin'
										aria-hidden='true'
									/>
									<span>Saving…</span>
								</>
							)}
							{editStatus.state === 'saved' && (
								<>
									<Check className='h-3 w-3 shrink-0' aria-hidden='true' />
									<span>
										{editStatus.count && editStatus.count > 1
											? `Saved ${editStatus.count} edits`
											: 'Saved'}
									</span>
								</>
							)}
							{editStatus.state === 'failed' && (
								<>
									<AlertCircle className='h-3 w-3 shrink-0' aria-hidden='true' />
									<span>
										Save failed
										{editStatus.stagedCount > 0
											? ` · ${editStatus.stagedCount} staged`
											: ''}
									</span>
								</>
							)}
							{editStatus.state === 'staged' && (
								<>
									<span
										className='h-2 w-2 rounded-full bg-amber-500 shrink-0'
										aria-hidden='true'
									/>
									<span>
										{editStatus.count} edit
										{editStatus.count === 1 ? '' : 's'} staged
									</span>
								</>
							)}
						</span>
					</>
				)}
			</div>

			<div className='flex shrink-0 items-center gap-2'>
				<div className='flex items-center gap-1.5 text-xs'>
					<span className='text-muted-foreground'>Limit:</span>
					<NumberInput
						value={limitInput}
						onChange={function (e) {
							handleLimitChange(e.target.value)
						}}
						className='h-6 w-20 text-xs px-2 text-center'
						title='Rows per page'
					/>
				</div>

				<div className='flex items-center gap-1.5 text-xs'>
					<span className='text-muted-foreground'>Offset:</span>
					<NumberInput
						value={offsetInput}
						onChange={function (e) {
							handleOffsetChange(e.target.value)
						}}
						className='h-6 w-20 text-xs px-2 text-center'
						title='Starting row'
					/>
				</div>

				<div className='hidden items-center gap-1 text-xs text-muted-foreground @3xl:flex'>
					<span>
						Page {currentPage} of {totalPages || 1}
					</span>
				</div>

				<div className='flex items-center rounded-md border border-input shadow-xs'>
					<Button
						variant='ghost'
						size='icon'
						className='h-6 w-6 rounded-none rounded-l-md border-r border-input'
						onClick={handlePrevPage}
						disabled={pagination.offset === 0}
						title='Previous page'
					>
						<ChevronLeft className='h-3.5 w-3.5' />
					</Button>
					<Button
						variant='ghost'
						size='icon'
						className='h-6 w-6 rounded-none rounded-r-md'
						onClick={handleNextPage}
						disabled={rowCount < pagination.limit}
						title='Next page'
					>
						<ChevronRight className='h-3.5 w-3.5' />
					</Button>
				</div>
			</div>
		</div>
	)
})
