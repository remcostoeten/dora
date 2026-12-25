import { ChevronDown, ChevronUp, Circle, RotateCcw, Scan } from 'lucide-react'
import { useId, useState, type KeyboardEvent } from 'react'
import { useIsTauri } from '@studio/core/data-provider'
import {
	demoChangeOf,
	requestDemoReset,
	useDemoState
} from '@studio/core/data-provider/adapters/pglite/demo-state'
import { dropTableSnapshotsForConnection } from '@studio/core/workspace-store'
import { Button } from '@studio/shared/ui/button'
import { NoticeArt } from './notice-art'
import { NOTICE_COPY, noticeLifetimeOf, noticeModeOf, type NoticeMode } from './notice-mode'
import { setNoticeFolded, takeNoticeFocus, useNoticeStore } from './notice-store'

type Props = {
	connectionId: string
}

type NoticeView = {
	mode: NoticeMode
	isFolded: boolean
}

function useNotice(connectionId: string): NoticeView | null {
	const isTauri = useIsTauri()
	const mode = noticeModeOf(connectionId)
	const isFolded = useNoticeStore((state) => state.folded.includes(mode))
	return isTauri || !connectionId ? null : { mode, isFolded }
}

function ModeIcon({ mode }: { mode: NoticeMode }) {
	if (mode === 'live') return <Circle className='size-2 fill-current stroke-none' />
	if (mode === 'demo') return <RotateCcw className='size-3 stroke-[2.5]' />
	return <Scan className='size-3 stroke-[2.5]' />
}

function ResetDemoButton({ connectionId }: Props) {
	const [isConfirming, setIsConfirming] = useState(false)

	function handleClick() {
		if (!isConfirming) {
			setIsConfirming(true)
			return
		}
		requestDemoReset(connectionId)
		dropTableSnapshotsForConnection(connectionId)
		window.location.reload()
	}

	return (
		<Button
			type='button'
			variant='ghost'
			onClick={handleClick}
			onBlur={() => setIsConfirming(false)}
			className='h-[18px] px-1 text-xs text-[var(--notice-text)] hover:bg-[color-mix(in_srgb,var(--notice-accent)_18%,transparent)] hover:text-[var(--notice-text)] focus-visible:bg-[var(--notice-accent)] focus-visible:text-[var(--notice-ink)]'
		>
			{isConfirming ? 'Discard my changes?' : 'Reset demo'}
		</Button>
	)
}

export function ConnectionNotice({ connectionId }: Props) {
	const notice = useNotice(connectionId)
	const titleId = useId()
	const isUnsaved = useDemoState((state) => Boolean(state.unsaved[connectionId]))
	const isChanged = useDemoState(() => demoChangeOf(connectionId) === 'changed')
	if (!notice || notice.isFolded) return null

	const { mode } = notice
	const copy = NOTICE_COPY[mode]

	function handleKeyDown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return
		event.stopPropagation()
		setNoticeFolded(mode, true)
	}

	return (
		<div className='@container shrink-0'>
			<section
				data-notice-mode={mode}
				aria-labelledby={titleId}
				onKeyDown={handleKeyDown}
				className='connection-notice relative m-2 grid grid-cols-[80px_minmax(0,1fr)_40px] items-center overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--notice-accent)_26%,var(--color-background))] @min-[560px]:m-3 @min-[560px]:grid-cols-[106px_minmax(0,1fr)_auto] @min-[740px]:grid-cols-[136px_minmax(0,1fr)_auto] @min-[920px]:grid-cols-[172px_minmax(0,1fr)_auto]'
			>
				<div
					aria-hidden='true'
					className='pointer-events-none relative col-start-1 row-start-1 grid min-h-18 place-items-center self-stretch @min-[560px]:row-span-2 @min-[560px]:min-h-26'
				>
					<div className='connection-notice-dots absolute inset-0 -right-3' />
					<NoticeArt mode={mode} />
				</div>
				<div className='col-start-2 row-start-1 flex flex-col items-start gap-1 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:gap-2.5 @min-[560px]:self-end @min-[560px]:pt-4'>
					<span className='inline-flex h-5 items-center gap-1 rounded bg-[var(--notice-accent)] px-1.5 font-mono text-2xs font-bold tracking-wider text-[var(--notice-ink)]'>
						<ModeIcon mode={mode} />
						{copy.tag}
					</span>
					<h2
						id={titleId}
						className='text-sm font-semibold tracking-tight text-foreground'
					>
						{copy.title}
					</h2>
				</div>
				<div className='col-span-3 row-start-2 px-3.5 pb-3 text-xs leading-[18px] text-[var(--notice-copy)] @min-[560px]:col-span-1 @min-[560px]:col-start-2 @min-[560px]:self-start @min-[560px]:px-0 @min-[560px]:pt-1.5 @min-[560px]:pb-4'>
					<p className='inline @min-[740px]:block'>{copy.source}</p>{' '}
					<p className='inline @min-[740px]:block'>
						{noticeLifetimeOf(connectionId)}{' '}
						{mode === 'demo' && isChanged && !isUnsaved && (
							<ResetDemoButton key={connectionId} connectionId={connectionId} />
						)}
					</p>
				</div>
				<Button
					ref={takeNoticeFocus}
					type='button'
					variant='ghost'
					aria-label='Collapse connection notice'
					title='Collapse connection notice'
					onClick={() => setNoticeFolded(mode, true)}
					className='col-start-3 row-start-1 m-2 size-7 gap-1.5 self-start p-0 text-xs text-[var(--notice-copy)] hover:bg-[color-mix(in_srgb,var(--notice-accent)_18%,transparent)] hover:text-[var(--notice-text)] focus-visible:bg-[var(--notice-accent)] focus-visible:text-[var(--notice-ink)] @min-[560px]:row-span-2 @min-[920px]:m-3 @min-[920px]:w-auto @min-[920px]:px-2 [&_svg]:size-3.5'
				>
					<span className='hidden @min-[920px]:inline'>Collapse</span>
					<ChevronUp />
				</Button>
			</section>
		</div>
	)
}

export function ConnectionNoticeChip({ connectionId }: Props) {
	const notice = useNotice(connectionId)
	if (!notice?.isFolded) return null

	const { mode } = notice
	const { status } = NOTICE_COPY[mode]

	return (
		<Button
			ref={takeNoticeFocus}
			type='button'
			variant='ghost'
			data-notice-mode={mode}
			aria-label={`${status}. Show connection notice`}
			title='Show connection notice'
			onClick={() => setNoticeFolded(mode, false)}
			className='h-6 gap-1.5 bg-[var(--notice-wash)] px-2 text-xs text-[var(--notice-text)] hover:bg-[color-mix(in_srgb,var(--notice-accent)_18%,var(--notice-wash))] hover:text-[var(--notice-text)] focus-visible:bg-[var(--notice-accent)] focus-visible:text-[var(--notice-ink)] [&_svg]:size-3'
		>
			<ModeIcon mode={mode} />
			{status}
			<ChevronDown />
		</Button>
	)
}
