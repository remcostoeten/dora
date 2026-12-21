import { useState, useRef, useEffect } from 'react'
import { Plus, X, ChevronLeft, ChevronRight, Copy } from 'lucide-react'
import { Spinner } from '@studio/shared/ui/spinner'
import { formatShortcutList, useEffectiveShortcuts } from '@studio/core/shortcuts'
import { useQueryTabs } from '../stores/tab-store'
import { cn } from '@studio/shared/utils/cn'
import {
	ContextMenu,
	ContextMenuTrigger,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator
} from '@studio/shared/ui/context-menu'

type Props = {
	onCloseTab: (tabId: string) => void
}

export function QueryTabBar({ onCloseTab }: Props) {
	const { tabs, activeTabId, setActiveTab, addTab, renameTab, duplicateTab } = useQueryTabs()
	const { closeTab } = useEffectiveShortcuts()

	const [editingTabId, setEditingTabId] = useState<string | null>(null)
	const [editValue, setEditValue] = useState('')
	const [showScrollButtons, setShowScrollButtons] = useState(false)
	const scrollContainerRef = useRef<HTMLDivElement>(null)
	const editInputRef = useRef<HTMLInputElement>(null)

	// Check if we need scroll buttons
	useEffect(
		function () {
			function checkOverflow() {
				const el = scrollContainerRef.current
				if (el) {
					setShowScrollButtons(el.scrollWidth > el.clientWidth)
				}
			}

			checkOverflow()
			const observer = new ResizeObserver(checkOverflow)
			if (scrollContainerRef.current) {
				observer.observe(scrollContainerRef.current)
			}
			return function () {
				observer.disconnect()
			}
		},
		[tabs.length]
	)

	// Focus input when editing
	useEffect(
		function () {
			if (editingTabId && editInputRef.current) {
				editInputRef.current.focus()
				editInputRef.current.select()
			}
		},
		[editingTabId]
	)

	function handleDoubleClick(tabId: string, title: string) {
		setEditingTabId(tabId)
		setEditValue(title)
	}

	function handleRenameSubmit(tabId: string) {
		const trimmed = editValue.trim()
		if (trimmed) {
			renameTab(tabId, trimmed)
		}
		setEditingTabId(null)
	}

	function handleMiddleClick(e: React.MouseEvent, tabId: string) {
		if (e.button === 1 && tabs.length > 1) {
			e.preventDefault()
			onCloseTab(tabId)
		}
	}

	useEffect(
		function scrollActiveTabIntoView() {
			const container = scrollContainerRef.current
			const activeTab = container?.querySelector<HTMLElement>(
				'[role="tab"][aria-selected="true"]'
			)
			activeTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
		},
		[activeTabId]
	)

	function focusTab(tabId: string) {
		requestAnimationFrame(function () {
			scrollContainerRef.current
				?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(tabId)}"]`)
				?.focus()
		})
	}

	function handleTabKeyDown(e: React.KeyboardEvent, index: number) {
		if (editingTabId) return
		const tab = tabs[index]
		const targets: Record<string, number> = {
			ArrowLeft: (index - 1 + tabs.length) % tabs.length,
			ArrowRight: (index + 1) % tabs.length,
			Home: 0,
			End: tabs.length - 1
		}
		if (e.key in targets) {
			e.preventDefault()
			const next = tabs[targets[e.key]]
			setActiveTab(next.id)
			focusTab(next.id)
			return
		}
		if (e.key === 'F2') {
			e.preventDefault()
			handleDoubleClick(tab.id, tab.title)
			return
		}
		if (e.key === 'Delete' && tabs.length > 1) {
			e.preventDefault()
			const neighbour = tabs[index + 1] ?? tabs[index - 1]
			onCloseTab(tab.id)
			focusTab(neighbour.id)
		}
	}

	function scrollLeft() {
		if (scrollContainerRef.current) {
			scrollContainerRef.current.scrollBy({ left: -200, behavior: 'smooth' })
		}
	}

	function scrollRight() {
		if (scrollContainerRef.current) {
			scrollContainerRef.current.scrollBy({ left: 200, behavior: 'smooth' })
		}
	}

	return (
		<div
			className='query-tab-bar flex items-center h-[33px] bg-sidebar border-b border-sidebar-border shrink-0 select-none'
			data-tauri-drag-region='true'
		>
			{/* Scroll left button */}
			{showScrollButtons && (
				<button
					className='flex items-center justify-center h-full w-6 shrink-0 text-muted-foreground hover:text-foreground transition-colors border-r border-sidebar-border'
					onClick={scrollLeft}
					title='Scroll tabs left'
					data-tauri-drag-region='false'
				>
					<ChevronLeft className='h-3 w-3' />
				</button>
			)}

			{/* Tab scroll container */}
			<div
				ref={scrollContainerRef}
				role='tablist'
				aria-label='Query tabs'
				aria-orientation='horizontal'
				className='flex items-end flex-1 overflow-x-auto scrollbar-hide h-full'
			>
				{tabs.map(function (tab, index) {
					const isActive = tab.id === activeTabId
					const isEditing = editingTabId === tab.id

					return (
						<ContextMenu key={tab.id}>
							<ContextMenuTrigger asChild>
								<button
									role='tab'
									aria-selected={isActive}
									tabIndex={isActive ? 0 : -1}
									data-tab-id={tab.id}
									aria-keyshortcuts='Delete F2'
									className={cn(
										'query-tab group relative flex items-center gap-1.5 h-full px-3 text-xs font-medium transition-[color,background-color] duration-150 border-r border-sidebar-border whitespace-nowrap min-w-[70px] max-w-[160px] outline-none focus-visible:bg-focus',
										isActive
											? 'bg-background text-foreground query-tab--active'
											: 'text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50'
									)}
									onClick={function () {
										setActiveTab(tab.id)
									}}
									onKeyDown={function (e) {
										handleTabKeyDown(e, index)
									}}
									onMouseDown={function (e) {
										handleMiddleClick(e, tab.id)
									}}
									onDoubleClick={function () {
										handleDoubleClick(tab.id, tab.title)
									}}
									title={tab.title}
									data-tauri-drag-region='false'
								>
									{/* Active indicator line */}
									{isActive && (
										<span className='absolute bottom-0 left-0 right-0 h-[2px] bg-primary query-tab-indicator' />
									)}

									{/* Executing spinner */}
									{tab.isExecuting && (
										<Spinner className='h-3 w-3 shrink-0 text-success-text' />
									)}

									{/* Dirty dot */}
									{tab.isDirty && !tab.isExecuting && (
										<span className='h-1.5 w-1.5 rounded-full bg-warning-text shrink-0' />
									)}

									{/* Tab title / edit input */}
									{isEditing ? (
										<input
											ref={editInputRef}
											className='bg-transparent border-none outline-none text-xs font-medium w-full min-w-[60px] text-foreground'
											value={editValue}
											onChange={function (e) {
												setEditValue(e.target.value)
											}}
											onBlur={function () {
												handleRenameSubmit(tab.id)
											}}
											onKeyDown={function (e) {
												if (e.key === 'Enter') {
													handleRenameSubmit(tab.id)
												} else if (e.key === 'Escape') {
													setEditingTabId(null)
												}
											}}
										/>
									) : (
										<span className='truncate'>{tab.title}</span>
									)}

									{/* Close button */}
									{tabs.length > 1 && !isEditing && (
										<span
											className={cn(
												'shrink-0 rounded-sm p-0.5 transition-all',
												isActive
													? 'opacity-60 hover:opacity-100 hover:bg-muted'
													: 'opacity-0 group-hover:opacity-60 hover:!opacity-100 hover:bg-muted'
											)}
											onClick={function (e) {
												e.stopPropagation()
												onCloseTab(tab.id)
											}}
											aria-hidden='true'
											title={`Close tab (${formatShortcutList(closeTab.combo)})`}
											data-tauri-drag-region='false'
										>
											<X className='h-3 w-3' />
										</span>
									)}
								</button>
							</ContextMenuTrigger>
							<ContextMenuContent>
								<ContextMenuItem
									onClick={function () {
										handleDoubleClick(tab.id, tab.title)
									}}
								>
									Rename Tab
								</ContextMenuItem>
								<ContextMenuItem
									onClick={function () {
										duplicateTab(tab.id)
									}}
								>
									<Copy className='size-3.5' />
									Duplicate Tab
								</ContextMenuItem>
								<ContextMenuSeparator />
								<ContextMenuItem
									disabled={tabs.length <= 1}
									variant='destructive'
									onClick={function () {
										onCloseTab(tab.id)
									}}
								>
									<X className='size-3.5' />
									Close Tab
								</ContextMenuItem>
							</ContextMenuContent>
						</ContextMenu>
					)
				})}

				{/* New tab button — sits right after the last tab */}
				<button
					className='flex items-center justify-center h-full w-8 shrink-0 text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50 transition-colors'
					onClick={addTab}
					title='New tab (Ctrl+T)'
					data-tauri-drag-region='false'
				>
					<Plus className='h-3.5 w-3.5' />
				</button>
			</div>

			{/* Scroll right button */}
			{showScrollButtons && (
				<button
					className='flex items-center justify-center h-full w-6 shrink-0 text-muted-foreground hover:text-foreground transition-colors border-l border-sidebar-border'
					onClick={scrollRight}
					title='Scroll tabs right'
					data-tauri-drag-region='false'
				>
					<ChevronRight className='h-3 w-3' />
				</button>
			)}
		</div>
	)
}
