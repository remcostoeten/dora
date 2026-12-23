import {
	memo,
	useCallback,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent
} from 'react'
import { Check, CornerDownLeft, Search, X } from 'lucide-react'
import { IconButton } from '@studio/shared/ui/icon-button'
import { cn } from '@studio/shared/utils/cn'
import { DATABASE_META } from '../database-icons'
import { SupportBadge } from '../support-badge'
import { detect, isActionable, type ActionableDetection, type Detection } from './detect'
import { DETAILS_ID } from './details-pane'
import { Kbd } from './kbd'
import {
	GROUPS,
	SOURCES,
	filterSources,
	getSource,
	type ListedSourceId,
	type Source
} from './sources'
import { useDialog, useDialogStore, useFocusRequest } from './store-context'

export const RAIL_ID = 'cd-rail'

type RailProps = {
	canOpenDataFiles: boolean
	onPickFiles: () => void
	onOpenDataFiles: (paths: string[]) => void
}

export function SourceRail({ canOpenDataFiles, onPickFiles, onOpenDataFiles }: RailProps) {
	const store = useDialogStore()
	const query = useDialog((state) => state.query)
	const current = useDialog((state) => state.source)
	const isOpen = useDialog((state) => state.railOpen)
	const deferred = useDeferredValue(query)
	const detection = useMemo(() => detect(deferred), [deferred])
	const [moved, setMoved] = useState<{ query: string; index: number } | null>(null)

	const offered = useMemo(
		() => SOURCES.filter((source) => canOpenDataFiles || source.id !== 'files'),
		[canOpenDataFiles]
	)
	const visible = useMemo(() => filterSources(offered, deferred), [offered, deferred])
	const currentIndex = visible.findIndex((source) => source.id === current)
	const isMoved = moved !== null && moved.query === deferred
	const restingIndex = deferred.trim() === '' ? Math.max(0, currentIndex) : 0
	const activeIndex = Math.min(isMoved ? moved.index : restingIndex, visible.length - 1)
	const isHighlighting = detection === null && (isMoved || deferred.trim() !== '')
	const activeId = isHighlighting ? visible[activeIndex]?.id : undefined

	useEffect(() => {
		if (!activeId) return
		const frameId = requestAnimationFrame(() => {
			document.getElementById(optionId(activeId))?.scrollIntoView({ block: 'nearest' })
		})
		return () => cancelAnimationFrame(frameId)
	}, [activeId])

	const choose = useCallback(
		(id: ListedSourceId) => {
			if (id === 'files') {
				onPickFiles()
				return
			}
			setMoved(null)
			store.getState().chooseSource(id)
			document.getElementById(DETAILS_ID)?.scrollTo({ top: 0 })
		},
		[onPickFiles, store]
	)

	function applyFound(found: ActionableDetection) {
		if (found.kind === 'datafile') {
			if (canOpenDataFiles) onOpenDataFiles([found.path])
			return
		}
		store.getState().applyDetection(found)
	}

	function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key === 'Enter') {
			event.preventDefault()
			const liveQuery = store.getState().query
			const found = detect(liveQuery)
			if (found) {
				if (isActionable(found)) applyFound(found)
				return
			}
			const target =
				liveQuery === deferred ? visible[activeIndex] : filterSources(offered, liveQuery)[0]
			if (target) choose(target.id)
			return
		}
		if (detection !== null || visible.length === 0) return
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault()
			const delta = event.key === 'ArrowDown' ? 1 : -1
			setMoved({
				query: deferred,
				index: (activeIndex + delta + visible.length) % visible.length
			})
		}
	}

	return (
		<aside
			id={RAIL_ID}
			aria-label='Data sources'
			className={cn(
				'flex min-h-0 w-56 flex-none flex-col border-r border-border bg-card px-3 pt-[17px] @max-2xl:absolute @max-2xl:inset-y-0 @max-2xl:left-0 @max-2xl:z-10 @max-2xl:shadow-lg',
				!isOpen && '@max-2xl:hidden'
			)}
		>
			<RailSearch query={query} activeId={activeId} onKeyDown={handleKeyDown} />
			{detection ? (
				<div id='cd-results' aria-live='polite' className='px-[3px] pt-4'>
					<DetectionResult
						detection={detection}
						canOpenDataFiles={canOpenDataFiles}
						onUse={applyFound}
					/>
				</div>
			) : visible.length === 0 ? (
				<p id='cd-results' className='px-2.5 py-5 text-xs text-muted-foreground'>
					No sources found
				</p>
			) : (
				<div
					id='cd-results'
					role='listbox'
					aria-label='Sources'
					className='min-h-0 flex-1 overflow-y-auto pb-3 scrollbar-hide'
				>
					{GROUPS.map((group) => {
						const items = visible.filter((source) => source.group === group.id)
						if (items.length === 0) return null
						return (
							<section key={group.id} aria-label={group.label}>
								<h3 className='px-2.5 pb-1.5 pt-(--cd-group) text-2xs font-medium uppercase leading-[14px] tracking-[0.085em] text-muted-foreground'>
									{group.label}
								</h3>
								{items.map((source) => (
									<SourceRow
										key={source.id}
										source={source}
										isHighlighted={activeId === source.id}
										isCurrent={source.id === current}
										onChoose={choose}
									/>
								))}
							</section>
						)
					})}
				</div>
			)}
		</aside>
	)
}

function optionId(id: ListedSourceId): string {
	return `cd-opt-${id}`
}

type SearchProps = {
	query: string
	activeId: ListedSourceId | undefined
	onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

function RailSearch({ query, activeId, onKeyDown }: SearchProps) {
	const store = useDialogStore()
	const ref = useRef<HTMLInputElement>(null)
	useFocusRequest('omni', ref)

	return (
		<div className='relative mx-[3px] flex-none'>
			<Search className='pointer-events-none absolute left-2.5 top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-muted-foreground' />
			<input
				ref={ref}
				id='cd-omni'
				value={query}
				onChange={(event) => store.getState().setQuery(event.target.value)}
				onKeyDown={onKeyDown}
				placeholder='Search or paste a URL'
				aria-label='Search sources or paste a connection URL'
				aria-keyshortcuts='/'
				autoComplete='off'
				spellCheck={false}
				role='combobox'
				aria-expanded
				aria-controls='cd-results'
				aria-autocomplete='list'
				aria-activedescendant={activeId ? optionId(activeId) : undefined}
				className='h-[33px] w-full rounded-lg border border-border bg-background pl-8 pr-8 text-xs outline-none transition-colors duration-150 placeholder:text-muted-foreground hover:bg-secondary/60 focus-visible:bg-accent'
			/>
			{query === '' ? (
				<Kbd className='pointer-events-none absolute right-[7px] top-1/2 -translate-y-1/2'>
					/
				</Kbd>
			) : (
				<IconButton
					label='Clear search'
					size='xs'
					onClick={() => {
						store.getState().setQuery('')
						ref.current?.focus()
					}}
					className='absolute right-[5px] top-1/2 -translate-y-1/2 text-muted-foreground active:scale-100'
				>
					<X />
				</IconButton>
			)}
		</div>
	)
}

type RowProps = {
	source: Source
	isHighlighted: boolean
	isCurrent: boolean
	onChoose: (id: ListedSourceId) => void
}

const SourceRow = memo(function SourceRow({
	source,
	isHighlighted,
	isCurrent,
	onChoose
}: RowProps) {
	return (
		<button
			type='button'
			id={optionId(source.id)}
			role='option'
			aria-selected={isCurrent}
			tabIndex={-1}
			title={source.blurb}
			onClick={() => onChoose(source.id)}
			className={cn(
				'mt-px flex h-(--cd-item) w-full items-center gap-[11px] rounded-lg px-[11px] text-left text-sm text-foreground/75 transition-colors duration-75 hover:bg-foreground/[0.08] hover:text-foreground',
				isCurrent &&
					'bg-foreground/[0.13] font-medium text-foreground hover:bg-foreground/[0.17]',
				isHighlighted && 'bg-focus text-foreground hover:bg-focus'
			)}
		>
			<span aria-hidden='true' className='flex-none'>
				{source.icon}
			</span>
			<span className='min-w-0 truncate'>{source.name}</span>
			{isCurrent ? (
				<Check aria-hidden='true' className='ml-auto h-3.5 w-3.5 flex-none' />
			) : (
				<SupportBadge engine={source.support} />
			)}
		</button>
	)
})

type ResultProps = {
	detection: Detection
	canOpenDataFiles: boolean
	onUse: (detection: ActionableDetection) => void
}

function DetectionResult({ detection, canOpenDataFiles, onUse }: ResultProps) {
	if (!isActionable(detection)) {
		return (
			<p role='alert' className='text-xs leading-relaxed text-destructive-text'>
				{detection.kind === 'unknown'
					? `Dora can't read ${detection.scheme}:// URLs.`
					: "Dora can't open this file. Use a SQLite, DuckDB, CSV, Parquet or JSON file."}
			</p>
		)
	}
	if (detection.kind === 'datafile' && !canOpenDataFiles) {
		return (
			<p className='text-xs leading-relaxed text-muted-foreground'>
				Data files open in the desktop app.
			</p>
		)
	}

	const { icon } = getSource(detection.kind === 'datafile' ? 'files' : detection.engine)
	return (
		<button
			type='button'
			onClick={() => onUse(detection)}
			className='flex w-full items-center gap-[11px] rounded-lg bg-foreground/[0.08] px-[11px] py-2 text-left text-sm transition-colors duration-75 hover:bg-foreground/[0.13] focus-visible:bg-focus'
		>
			<span aria-hidden='true' className='flex-none'>
				{icon}
			</span>
			<span className='min-w-0 flex-1'>
				<span className='block truncate font-medium'>{titleOf(detection)}</span>
				<span className='block truncate text-xs text-muted-foreground'>
					{subtitleOf(detection)}
				</span>
			</span>
			<CornerDownLeft
				aria-hidden='true'
				className='h-3.5 w-3.5 flex-none text-muted-foreground'
			/>
		</button>
	)
}

function titleOf(detection: ActionableDetection): string {
	if (detection.kind === 'datafile') return 'Data file'
	const engine = DATABASE_META[detection.engine].name
	if (detection.kind === 'file') return `${engine} file`
	return detection.kind === 'url' && detection.provider
		? `${engine} on ${detection.provider}`
		: engine
}

function subtitleOf(detection: ActionableDetection): string {
	if (detection.kind === 'url') return detection.host
	if (detection.kind === 'partial') return 'Fill in the rest'
	return detection.path
}
