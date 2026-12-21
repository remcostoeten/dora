import { Bell, Trash2, ArrowDownRight, Pencil } from 'lucide-react'
import { useRef, useEffect } from 'react'
import { Button } from '@studio/shared/ui/button'
import { Badge } from '@studio/shared/ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from '@studio/shared/ui/popover'
import { Tooltip, TooltipTrigger, TooltipContent } from '@studio/shared/ui/tooltip'
import { cn } from '@studio/shared/utils/cn'
import type { ChangeEvent, ChangeType } from '@studio/core/live-monitor'
import { EmptyState } from '@studio/shared/ui/empty-state'
import { IconStack } from '@studio/shared/ui/empty-state-illustrations'

type Props = {
	events: ChangeEvent[]
	unreadCount: number
	onClear: () => void
	onMarkRead: () => void
}

const CHANGE_ICONS: Record<ChangeType, typeof ArrowDownRight> = {
	insert: ArrowDownRight,
	update: Pencil,
	delete: Trash2
}

const CHANGE_COLORS: Record<ChangeType, string> = {
	insert: 'bg-success-soft text-success-text border-success-border',
	update: 'bg-warning-soft text-warning-text border-warning-border',
	delete: 'bg-destructive-soft text-destructive-text border-destructive-border'
}

const CHANGE_DOT_COLORS: Record<ChangeType, string> = {
	insert: 'bg-success-text',
	update: 'bg-warning-text',
	delete: 'bg-destructive-text'
}

function formatTimestamp(ts: number): string {
	const date = new Date(ts)
	const hours = date.getHours().toString().padStart(2, '0')
	const minutes = date.getMinutes().toString().padStart(2, '0')
	const seconds = date.getSeconds().toString().padStart(2, '0')
	return `${hours}:${minutes}:${seconds}`
}

function formatRelativeTime(ts: number): string {
	const diff = Date.now() - ts
	if (diff < 60000) return 'just now'
	if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
	return `${Math.floor(diff / 3600000)}h ago`
}

export function ChangeFeed({ events, unreadCount, onClear, onMarkRead }: Props) {
	const scrollRef = useRef<HTMLDivElement>(null)

	useEffect(
		function scrollToTop() {
			if (scrollRef.current && events.length > 0) {
				scrollRef.current.scrollTop = 0
			}
		},
		[events.length]
	)

	return (
		<Popover
			onOpenChange={function (open) {
				if (open) onMarkRead()
			}}
		>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							className='h-7 w-7 relative'
							aria-label={
								unreadCount > 0 ? `${unreadCount} unread changes` : 'Change feed'
							}
						>
							<Bell className='h-4 w-4' />
							{unreadCount > 0 && (
								<span className='absolute -top-0.5 -right-0.5 flex items-center justify-center h-4 min-w-4 px-1 rounded-full bg-success text-2xs font-medium text-success-foreground'>
									{unreadCount > 9 ? '9+' : unreadCount}
								</span>
							)}
						</Button>
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent>
					{unreadCount > 0 ? `${unreadCount} unread changes` : 'Change feed'}
				</TooltipContent>
			</Tooltip>
			<PopoverContent className='w-80 p-0' align='end' sideOffset={8}>
				<div className='flex items-center justify-between p-3 border-b border-sidebar-border'>
					<div className='flex items-center gap-2'>
						<Bell className='h-4 w-4 text-muted-foreground' />
						<span className='text-sm font-medium'>Changes</span>
						{events.length > 0 && (
							<Badge variant='secondary' className='text-2xs h-5 px-1.5'>
								{events.length}
							</Badge>
						)}
					</div>
					{events.length > 0 && (
						<Button
							variant='ghost'
							size='sm'
							className='h-6 text-xs text-muted-foreground'
							onClick={onClear}
						>
							Clear all
						</Button>
					)}
				</div>

				<div ref={scrollRef} className='max-h-80 overflow-y-auto'>
					{events.length === 0 ? (
						<EmptyState
							size='xs'
							headingLevel='h3'
							loop
							illustration={<IconStack icon={<Bell />} />}
							title='No changes detected'
							description='Enable live monitor to start tracking.'
						/>
					) : (
						<div className='divide-y divide-sidebar-border'>
							{events.map(function (event) {
								const Icon = CHANGE_ICONS[event.changeType]
								return (
									<div
										key={event.id}
										className='flex items-start gap-3 p-3 hover:bg-muted/50 transition-colors'
									>
										<div
											className={cn(
												'flex items-center justify-center h-7 w-7 rounded-md border shrink-0 mt-0.5',
												CHANGE_COLORS[event.changeType]
											)}
										>
											<Icon className='h-3.5 w-3.5' />
										</div>
										<div className='flex-1 min-w-0'>
											<div className='flex items-center gap-1.5 mb-0.5'>
												<span
													className={cn(
														'h-1.5 w-1.5 rounded-full shrink-0',
														CHANGE_DOT_COLORS[event.changeType]
													)}
												/>
												<span className='text-xs font-medium text-foreground truncate'>
													{event.tableName}
												</span>
											</div>
											<p className='text-xs text-muted-foreground leading-relaxed'>
												{event.summary}
											</p>
											<span className='text-2xs text-subtle-foreground mt-1 block'>
												{formatTimestamp(event.timestamp)} ·{' '}
												{formatRelativeTime(event.timestamp)}
											</span>
										</div>
									</div>
								)
							})}
						</div>
					)}
				</div>
			</PopoverContent>
		</Popover>
	)
}
