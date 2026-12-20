import { lazy, Suspense, useState } from 'react'
import { Info, Settings, Sparkles } from 'lucide-react'
import type { Theme } from '@studio/shared/lib/appearance-store'
import { Button } from '@studio/shared/ui/button'
import { Popover, PopoverTrigger, PopoverContent } from '@studio/shared/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@studio/shared/ui/tooltip'
import { ProjectInfoPanel } from './project-info-panel'
import { CURRENT_VERSION } from '../current-version'
import { SidebarPanelToggle } from './sidebar-panel-toggle'
import { ThemeSwatches } from './theme-swatches'

function loadChangelogPanel() {
	return import('./changelog-panel')
}

function preloadChangelogPanel() {
	void loadChangelogPanel().catch(function ignorePreloadFailure() {})
}

const ChangelogPanel = lazy(function () {
	return loadChangelogPanel().then(function (m) {
		return { default: m.ChangelogPanel }
	})
})

type ToolbarAction = 'project-info' | 'theme' | 'settings' | 'changelog'

type ToolbarItem = {
	id: ToolbarAction
	icon: React.ComponentType<{ className?: string }>
	label: string
}

const TOOLBAR_ITEMS: ToolbarItem[] = [
	{ id: 'changelog', icon: Sparkles, label: "What's new" },
	{ id: 'project-info', icon: Info, label: 'Project Info' }
]

type Props = {
	onAction?: (action: ToolbarAction) => void
	onToggleSidebar?: () => void
	isSidebarOpen?: boolean
}

export function BottomToolbar({ onAction, onToggleSidebar, isSidebarOpen = true }: Props) {
	const [changelogOpened, setChangelogOpened] = useState(false)

	return (
		<div className='flex shrink-0 items-end justify-between gap-2 border-t border-sidebar-border px-2 py-1.5'>
			<div className='flex min-w-0 flex-col items-start gap-1'>
				<ThemeSwatches />
				<div className='flex items-center gap-1'>
					{TOOLBAR_ITEMS.map(function (item) {
						if (item.id === 'changelog') {
							return (
								<Popover
									key={item.id}
									onOpenChange={function (open) {
										if (open) setChangelogOpened(true)
									}}
								>
									<PopoverTrigger asChild>
										<div>
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant='ghost'
														size='icon'
														aria-label={item.label}
														onPointerEnter={preloadChangelogPanel}
														onFocus={preloadChangelogPanel}
														className='h-6 w-6 text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent'
													>
														<item.icon className='h-4 w-4' />
													</Button>
												</TooltipTrigger>
												<TooltipContent side='top' className='text-xs'>
													What's new (v{CURRENT_VERSION})
												</TooltipContent>
											</Tooltip>
										</div>
									</PopoverTrigger>
									<PopoverContent
										side='right'
										align='end'
										sideOffset={16}
										className='w-[min(420px,calc(100vw-1rem))] p-0 mb-2 ml-2 overflow-hidden'
										style={{
											maxHeight:
												'min(calc(var(--app-height) - 1rem), var(--radix-popover-content-available-height), 640px)'
										}}
									>
										{changelogOpened && (
											<Suspense
												fallback={
													<div className='p-4 text-xs text-muted-foreground'>
														Loading changelog…
													</div>
												}
											>
												<ChangelogPanel />
											</Suspense>
										)}
									</PopoverContent>
								</Popover>
							)
						}

						if (item.id === 'project-info') {
							return (
								<Popover key={item.id}>
									<PopoverTrigger asChild>
										<div>
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant='ghost'
														size='icon'
														aria-label={item.label}
														className='h-6 w-6 text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent'
													>
														<item.icon className='h-4 w-4' />
													</Button>
												</TooltipTrigger>
												<TooltipContent side='top' className='text-xs'>
													{item.label}
												</TooltipContent>
											</Tooltip>
										</div>
									</PopoverTrigger>
									<PopoverContent
										side='right'
										align='end'
										sideOffset={16}
										className='w-[min(340px,calc(100vw-1rem))] p-0 mb-2 ml-2'
									>
										<ProjectInfoPanel />
									</PopoverContent>
								</Popover>
							)
						}

						return null
					})}
				</div>
			</div>

			<div className='flex flex-col items-center gap-1'>
				{onToggleSidebar && (
					<SidebarPanelToggle isOpen={isSidebarOpen} onToggle={onToggleSidebar} />
				)}
				{onToggleSidebar && (
					<div
						className='h-px w-5 bg-sidebar-border'
						role='separator'
						aria-orientation='horizontal'
					/>
				)}
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							aria-label='Settings'
							className='h-6 w-6 text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent'
							onClick={function () {
								onAction?.('settings')
							}}
						>
							<Settings className='h-4 w-4' />
						</Button>
					</TooltipTrigger>
					<TooltipContent side='top' className='text-xs'>
						Settings
					</TooltipContent>
				</Tooltip>
			</div>
		</div>
	)
}

export type { ToolbarAction, Theme }
