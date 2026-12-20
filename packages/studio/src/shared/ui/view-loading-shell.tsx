import type { ReactNode } from 'react'
import {
	ArrowLeftRight,
	ChevronRight,
	Database,
	GitCompareArrows,
	Network,
	PanelLeft,
	Search,
	SquareTerminal,
	Table2
} from 'lucide-react'
import { Skeleton, TableSkeleton } from '@studio/shared/ui/skeleton'
import { cn } from '@studio/shared/utils/cn'

type ViewId = 'database-studio' | 'sql-console' | 'schema-visualizer' | 'docker' | 'orm-cockpit'

function LoadingFrame({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<div
			className={cn(
				'flex h-full flex-col bg-background text-foreground animate-in fade-in duration-300',
				className
			)}
			aria-hidden='true'
		>
			{children}
		</div>
	)
}

function ToolbarChip({ width }: { width: string }) {
	return <Skeleton className={cn('h-7 rounded-full', width)} />
}

export function DatabaseStudioLoadingShell() {
	return (
		<LoadingFrame>
			<div className='border-b border-border bg-card/70 px-4 py-3'>
				<div className='flex flex-wrap items-center justify-between gap-3'>
					<div className='flex min-w-0 items-center gap-3'>
						<div className='flex h-9 w-9 items-center justify-center rounded-md border border-border bg-background/80'>
							<Table2 className='h-4 w-4 text-muted-foreground' />
						</div>
						<div className='space-y-2'>
							<Skeleton className='h-3 w-24' />
							<Skeleton className='h-5 w-40' />
						</div>
					</div>
					<div className='flex items-center gap-2'>
						<Skeleton className='h-9 w-9 rounded-md' />
						<Skeleton className='h-9 w-24 rounded-md' />
						<Skeleton className='h-9 w-28 rounded-md' />
					</div>
				</div>
				<div className='mt-4 flex flex-wrap items-center gap-2'>
					<ToolbarChip width='w-24' />
					<ToolbarChip width='w-28' />
					<ToolbarChip width='w-20' />
					<ToolbarChip width='w-32' />
				</div>
			</div>

			<div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
				<div className='border-b border-border/80 bg-sidebar/20 px-4 py-2'>
					<div className='flex items-center gap-3'>
						<PanelLeft className='h-4 w-4 text-muted-foreground' />
						<Skeleton className='h-4 w-36' />
						<div className='ml-auto flex items-center gap-2'>
							<Skeleton className='h-4 w-16' />
							<Skeleton className='h-4 w-12' />
						</div>
					</div>
				</div>
				<div className='min-h-0 flex-1 overflow-hidden'>
					<TableSkeleton rows={12} columns={6} />
				</div>
				<div className='border-t border-border bg-card/60 px-4 py-2'>
					<div className='flex items-center gap-3'>
						<Skeleton className='h-3.5 w-24' />
						<Skeleton className='h-3.5 w-20' />
						<div className='ml-auto'>
							<Skeleton className='h-3.5 w-28' />
						</div>
					</div>
				</div>
			</div>
		</LoadingFrame>
	)
}

export function SqlConsoleLoadingShell() {
	return (
		<LoadingFrame className='flex-row'>
			<div className='flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'>
				<div className='flex h-10 shrink-0 items-center justify-between gap-3 border-b border-sidebar-border bg-sidebar px-3'>
					<div className='flex min-w-0 items-center gap-2'>
						<div className='hidden items-center gap-2 rounded-md border border-sidebar-border/60 bg-sidebar-accent/35 px-2.5 py-1 sm:flex'>
							<SquareTerminal className='h-3.5 w-3.5 text-muted-foreground' />
							<Skeleton className='h-3 w-20' />
						</div>
						<Skeleton className='h-8 w-8 rounded-md' />
						<Skeleton className='h-7 w-[184px] rounded-lg' />
					</div>
					<div className='flex items-center gap-2'>
						<Skeleton className='h-6 w-6 rounded-md' />
						<Skeleton className='h-6 w-6 rounded-md' />
						<Skeleton className='h-6 w-6 rounded-md' />
					</div>
				</div>

				<div className='flex h-[33px] shrink-0 items-center gap-1 border-b border-sidebar-border bg-sidebar px-2'>
					{['w-24', 'w-20'].map(function (width) {
						return <Skeleton key={width} className={cn('h-6 rounded-md', width)} />
					})}
				</div>

				<div className='grid min-h-0 flex-1 grid-rows-[minmax(0,55fr)_minmax(0,45fr)] overflow-hidden'>
					<div className='flex min-h-0 flex-col'>
						<div className='relative flex-1 bg-editor p-4'>
							<div className='h-full rounded-xl border border-border/60 bg-black/20 p-4'>
								<div className='space-y-3'>
									{['w-5/12', 'w-8/12', 'w-6/12', 'w-7/12', 'w-4/12'].map(
										function (width, index) {
											return (
												<Skeleton
													key={index}
													className={cn('h-4 bg-white/10', width)}
												/>
											)
										}
									)}
								</div>
							</div>
						</div>
						<div className='flex h-9 shrink-0 items-center justify-between gap-2 border-t border-sidebar-border bg-sidebar px-2'>
							<div className='flex items-center gap-1'>
								{['w-16', 'w-7', 'w-7', 'w-7'].map(function (width, index) {
									return (
										<Skeleton
											key={index}
											className={cn('h-7 rounded-md', width)}
										/>
									)
								})}
							</div>
							<Skeleton className='h-7 w-16 rounded-md' />
						</div>
					</div>
					<div className='min-h-0 border-t border-border bg-card/60 p-3'>
						<TableSkeleton rows={4} columns={4} />
					</div>
				</div>
			</div>

			<div
				className='hidden h-full shrink-0 border-l border-sidebar-border bg-sidebar p-3 lg:block'
				style={{ width: 256 }}
			>
				<div className='space-y-3'>
					<div className='flex items-center gap-2 rounded-md border border-border bg-background/60 px-3 py-2'>
						<Search className='h-4 w-4 text-muted-foreground' />
						<Skeleton className='h-4 w-24' />
					</div>
					{Array.from({ length: 6 }).map(function (_, index) {
						return (
							<div
								key={index}
								className='rounded-lg border border-border/70 bg-card/60 p-3'
							>
								<Skeleton className='h-4 w-28' />
								<Skeleton className='mt-2 h-3 w-20' />
							</div>
						)
					})}
				</div>
			</div>
		</LoadingFrame>
	)
}

export function SchemaVisualizerCanvasLoadingState() {
	return (
		<div className='relative min-h-0 flex-1 overflow-hidden border-t border-border/40 bg-background'>
			<div className='absolute inset-0 opacity-60'>
				<div className='absolute left-[8%] top-[14%] h-28 w-52 rounded-xl border border-border/80 bg-card/85 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.24)]'>
					<Skeleton className='h-4 w-24' />
					<div className='mt-4 space-y-2'>
						<Skeleton className='h-3 w-10/12' />
						<Skeleton className='h-3 w-8/12' />
						<Skeleton className='h-3 w-9/12' />
					</div>
				</div>
				<div className='absolute left-[38%] top-[22%] h-32 w-56 rounded-xl border border-border/80 bg-card/85 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.24)]'>
					<Skeleton className='h-4 w-28' />
					<div className='mt-4 space-y-2'>
						<Skeleton className='h-3 w-11/12' />
						<Skeleton className='h-3 w-7/12' />
						<Skeleton className='h-3 w-10/12' />
						<Skeleton className='h-3 w-8/12' />
					</div>
				</div>
				<div className='absolute left-[68%] top-[12%] h-28 w-48 rounded-xl border border-border/80 bg-card/85 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.24)]'>
					<Skeleton className='h-4 w-20' />
					<div className='mt-4 space-y-2'>
						<Skeleton className='h-3 w-9/12' />
						<Skeleton className='h-3 w-10/12' />
						<Skeleton className='h-3 w-7/12' />
					</div>
				</div>
				<div className='absolute left-[24%] top-[31%] h-px w-[18%] bg-border/70' />
				<div className='absolute left-[56%] top-[28%] h-px w-[12%] bg-border/70' />
			</div>

			<div className='absolute bottom-4 left-4 rounded-xl border border-border/80 bg-card/85 px-3 py-2'>
				<div className='flex items-center gap-2'>
					<Database className='h-3.5 w-3.5 text-muted-foreground' />
					<Skeleton className='h-3.5 w-16' />
					<Skeleton className='h-3.5 w-12' />
				</div>
			</div>

			<div className='absolute bottom-4 right-4 rounded-xl border border-border/80 bg-card/85 p-3'>
				<div className='space-y-2'>
					<Skeleton className='h-3.5 w-24' />
					<Skeleton className='h-3.5 w-20' />
					<Skeleton className='h-3.5 w-28' />
				</div>
			</div>
		</div>
	)
}

export function SchemaVisualizerLoadingShell() {
	return (
		<LoadingFrame className='schema-visualizer'>
			<div className='border-b border-border bg-card/70 px-4 py-3'>
				<div className='flex flex-wrap items-center justify-between gap-3'>
					<div className='flex min-w-0 items-center gap-3'>
						<div className='flex h-9 w-9 items-center justify-center rounded-md border border-border bg-background/80'>
							<Network className='h-4 w-4 text-muted-foreground' />
						</div>
						<div className='space-y-2'>
							<Skeleton className='h-3 w-24' />
							<Skeleton className='h-5 w-44' />
						</div>
					</div>
					<div className='flex items-center gap-2'>
						<Skeleton className='h-9 w-40 rounded-md' />
						<Skeleton className='h-9 w-24 rounded-md' />
						<Skeleton className='h-9 w-9 rounded-md' />
					</div>
				</div>
				<div className='mt-4 flex flex-wrap items-center gap-2'>
					<ToolbarChip width='w-24' />
					<ToolbarChip width='w-20' />
					<ToolbarChip width='w-20' />
					<ToolbarChip width='w-28' />
				</div>
			</div>

			<SchemaVisualizerCanvasLoadingState />
		</LoadingFrame>
	)
}

export function DockerLoadingShell() {
	return (
		<LoadingFrame>
			<div className='border-b border-border bg-card/70 px-4 py-3'>
				<div className='flex flex-wrap items-center justify-between gap-3'>
					<div className='space-y-2'>
						<Skeleton className='h-3 w-24' />
						<Skeleton className='h-5 w-40' />
					</div>
					<div className='flex items-center gap-2'>
						<Skeleton className='h-9 w-32 rounded-md' />
						<Skeleton className='h-9 w-24 rounded-md' />
					</div>
				</div>
				<div className='mt-4 flex flex-wrap items-center gap-2'>
					<Skeleton className='h-9 w-64 rounded-md' />
					<ToolbarChip width='w-20' />
					<ToolbarChip width='w-24' />
					<ToolbarChip width='w-24' />
				</div>
			</div>

			<div className='grid min-h-0 flex-1 grid-cols-[360px_minmax(0,1fr)] overflow-hidden'>
				<div className='border-r border-border bg-sidebar/20 p-3'>
					<div className='space-y-3'>
						{Array.from({ length: 5 }).map(function (_, index) {
							return (
								<div
									key={index}
									className='rounded-xl border border-border/70 bg-card/60 p-4'
								>
									<div className='flex items-start gap-3'>
										<Skeleton className='h-10 w-10 rounded-md' />
										<div className='min-w-0 flex-1 space-y-2'>
											<Skeleton className='h-4 w-32' />
											<Skeleton className='h-3 w-24' />
											<div className='flex gap-2 pt-1'>
												<Skeleton className='h-6 w-16 rounded-full' />
												<Skeleton className='h-6 w-20 rounded-full' />
											</div>
										</div>
									</div>
								</div>
							)
						})}
					</div>
				</div>

				<div className='p-4'>
					<div className='h-full rounded-2xl border border-border bg-card/70 p-4'>
						<div className='flex items-center justify-between gap-3'>
							<div className='space-y-2'>
								<Skeleton className='h-5 w-40' />
								<Skeleton className='h-3 w-24' />
							</div>
							<div className='flex gap-2'>
								<Skeleton className='h-9 w-24 rounded-md' />
								<Skeleton className='h-9 w-28 rounded-md' />
							</div>
						</div>
						<div className='mt-6 grid gap-3 md:grid-cols-3'>
							{Array.from({ length: 3 }).map(function (_, index) {
								return (
									<div
										key={index}
										className='rounded-xl border border-border/70 bg-background/60 p-4'
									>
										<Skeleton className='h-3.5 w-20' />
										<Skeleton className='mt-3 h-6 w-16' />
									</div>
								)
							})}
						</div>
						<div className='mt-6 space-y-3'>
							<Skeleton className='h-4 w-28' />
							<Skeleton className='h-28 w-full rounded-xl' />
							<Skeleton className='h-28 w-full rounded-xl' />
						</div>
					</div>
				</div>
			</div>
		</LoadingFrame>
	)
}

function DiffSectionSkeleton({
	titleWidth,
	hintWidth,
	rowWidths
}: {
	titleWidth: string
	hintWidth: string
	rowWidths: string[]
}) {
	return (
		<div>
			<div className='flex items-center gap-2 px-4 pb-2 pt-5'>
				<Skeleton className={cn('h-3.5', titleWidth)} />
				<Skeleton className={cn('h-3', hintWidth)} />
				<Skeleton className='ml-auto h-3 w-16' />
			</div>
			<div className='flex flex-col gap-0.5 px-2.5'>
				{rowWidths.map((width, index) => (
					<div key={index} className='flex h-[38px] items-center gap-2 px-2'>
						<Skeleton className='h-3.5 w-3.5 rounded' />
						<ChevronRight className='h-3 w-3 shrink-0 text-muted-foreground/40' />
						<Skeleton className={cn('h-3.5', width)} />
						<Skeleton className='h-3 w-24' />
						<Skeleton className='ml-auto h-3 w-[86px]' />
					</div>
				))}
			</div>
		</div>
	)
}

export function SchemaDiffBodySkeleton() {
	return (
		<div
			className='grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(380px,46%)]'
			aria-hidden='true'
		>
			<div className='min-w-0 overflow-hidden border-r border-border/70'>
				<div className='border-b border-border/70 p-4'>
					<Skeleton className='h-2.5 w-32' />
					<Skeleton className='mt-3 h-4 w-3/5' />
					<div className='mt-3 flex divide-x divide-border/70 rounded-lg border border-border/70 bg-card'>
						{['w-12', 'w-16', 'w-20', 'w-16'].map((width, index) => (
							<div key={index} className='flex-1 space-y-2 px-3 py-2'>
								<Skeleton className={cn('h-2.5', width)} />
								<Skeleton className='h-4 w-6' />
							</div>
						))}
					</div>
				</div>
				<div className='flex h-[47px] items-center gap-2 border-b border-border/70 px-4'>
					<Skeleton className='h-3.5 w-3.5 rounded' />
					<Skeleton className='h-[30px] w-72 rounded-md' />
					<Skeleton className='ml-auto h-7 w-24 rounded-md' />
				</div>
				<DiffSectionSkeleton
					titleWidth='w-44'
					hintWidth='w-40'
					rowWidths={['w-24', 'w-20', 'w-28']}
				/>
				<DiffSectionSkeleton titleWidth='w-44' hintWidth='w-48' rowWidths={['w-24']} />
			</div>
			<div className='flex min-w-0 flex-col bg-editor'>
				<div className='flex h-[45px] shrink-0 items-center gap-2.5 border-b border-border/70 px-4'>
					<Skeleton className='h-2.5 w-20' />
					<Skeleton className='h-3 w-36' />
				</div>
				<div className='min-h-0 flex-1 space-y-2.5 overflow-hidden p-4'>
					{['w-16', 'w-3/5', 'w-2/5', 'w-1/2', 'w-2/5', 'w-8', 'w-4/5'].map(
						(width, index) => (
							<Skeleton key={index} className={cn('h-3', width)} />
						)
					)}
				</div>
			</div>
		</div>
	)
}

export function SchemaDiffLoadingShell() {
	return (
		<LoadingFrame>
			<div className='flex h-11 shrink-0 items-center gap-2 border-b border-border/70 pl-3 pr-1.5'>
				<GitCompareArrows className='h-[15px] w-[15px] text-muted-foreground' />
				<Skeleton className='h-4 w-20' />
				<Skeleton className='ml-3 h-5 w-40' />
				<Skeleton className='ml-auto h-7 w-24 rounded-md' />
			</div>
			<div className='flex h-[38px] shrink-0 items-center gap-0.5 border-b border-border/70 px-2'>
				<div className='flex h-7 items-center gap-1.5 px-2.5'>
					<GitCompareArrows className='h-3.5 w-3.5 text-muted-foreground/50' />
					<Skeleton className='h-3 w-16' />
				</div>
				<div className='flex h-7 items-center gap-1.5 px-2.5'>
					<ArrowLeftRight className='h-3.5 w-3.5 text-muted-foreground/50' />
					<Skeleton className='h-3 w-14' />
				</div>
			</div>
			<div className='min-h-0 flex-1'>
				<SchemaDiffBodySkeleton />
			</div>
		</LoadingFrame>
	)
}

export function ViewLoadingShell({ view }: { view: ViewId }) {
	if (view === 'sql-console') {
		return <SqlConsoleLoadingShell />
	}
	if (view === 'orm-cockpit') {
		return <SchemaDiffLoadingShell />
	}
	if (view === 'schema-visualizer') {
		return <SchemaVisualizerLoadingShell />
	}
	if (view === 'docker') {
		return <DockerLoadingShell />
	}
	return <DatabaseStudioLoadingShell />
}
