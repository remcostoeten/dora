import type { NoticeMode } from './notice-mode'

type Props = {
	x: number
	y: number
}

function Spark({ x, y }: Props) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path fill='var(--notice-accent)' d='M0-3h1v2h1v1h2v1H2v1H1v2H0V2h-1V1h-2V0h2v-1h1Z' />
			<path fill='var(--notice-light)' d='M0-1h1v1h1v1H1v1H0V1h-1V0h1Z' />
		</g>
	)
}

function Disk({ y }: { y: number }) {
	return (
		<g transform={`translate(0 ${y})`}>
			<path
				fill='var(--notice-ink)'
				d='M-15 0h30v7h-1v1h-2v1h-3v1H5v1H-5v-1h-4V9h-3V8h-2V7h-1Z'
			/>
			<path
				fill='var(--notice-shade)'
				d='M-14 0h28v6h-1v1h-2v1H8v1H4v1h-8V9h-4V8h-3V7h-2V6h-1Z'
			/>
			<path fill='var(--notice-mid)' d='M-14 0H0v10h-4V9h-4V8h-3V7h-2V6h-1Z' />
			<path fill='var(--notice-deep)' d='M4 3h7v5H8v1H4ZM0 6h2v4H0Z' />
			<path
				fill='var(--notice-accent)'
				d='M-14 0h2v7h-1V6h-1Zm4 2h3v6h-3Zm5 3h1v4h-1ZM13 1h1v5h-1Z'
			/>
			<path fill='var(--notice-light)' d='M-10 4h1v3h-1Zm16 1h2v2H6Zm4-1h1v2h-1Z' />
			<path
				fill='var(--notice-ink)'
				d='M-14 0h28v2h-2v1h-2v1H7v1H3v1h-6V5h-4V4h-3V3h-2V2h-2Z'
			/>
		</g>
	)
}

function Badge({ mode }: { mode: NoticeMode }) {
	if (mode === 'demo') {
		return (
			<g transform='translate(62 28)'>
				<path fill='var(--notice-ink)' d='M-8-7H8V8H-8Z' />
				<path
					fill='var(--notice-light)'
					d='M-5-5h2v2h1v-1h5v1h2v2h1v4H4v-4H3v-1h-5v1h2v2h-5Zm0 8h2v1h6V3h2v2H3v1h-6V5h-2Z'
				/>
			</g>
		)
	}
	if (mode === 'sample') {
		return (
			<g transform='translate(62 28)'>
				<path fill='var(--notice-ink)' d='M-9-7H9V8H-9Z' />
				<path fill='var(--notice-accent)' d='M-8-6H8V7H-8Z' />
				<path
					fill='var(--notice-deep)'
					d='M-6-1h4v2h-4Zm6 0h6v2H0Zm-6 4h4v2h-4Zm6 0h6v2H0Z'
				/>
			</g>
		)
	}
	return null
}

export function NoticeArt({ mode }: { mode: NoticeMode }) {
	return (
		<svg
			viewBox='0 0 96 48'
			shapeRendering='crispEdges'
			className='absolute h-14 w-28 overflow-visible @min-[560px]:h-16 @min-[560px]:w-32 @min-[740px]:h-20 @min-[740px]:w-40 @min-[920px]:h-24 @min-[920px]:w-48'
		>
			<g
				fill='none'
				stroke='var(--notice-accent)'
				strokeWidth='.6'
				strokeLinecap='square'
				opacity='.36'
			>
				<path d='M0 16h11l11 6h9l10 5M0 31h11l6-3h11l11 6M10 48l18-10h8l6-3M20 48l9-5h7l5-3M52 29l13-7h6l9-5h6M52 36l12-6h10l6 3h6M61 36l6 3h6l14 8M18 5l8 4v5l8 4' />
				<path d='M0 35h13l6-3h10M65 26h8l5-3h7M59 40l12 6h8' opacity='.55' />
			</g>
			<path
				fill='var(--notice-accent)'
				d='M10 15h2v2h-2Zm7 12h2v2h-2Zm5 13h2v2h-2Zm64-8h2v2h-2Zm-7-16h2v2h-2Zm-6 22h2v2h-2ZM25 9h2v2h-2Z'
			/>
			<g transform='translate(48 0)'>
				<path
					fill='var(--notice-ink)'
					d='M-21 31h3v-2h4v-2h4v-2h20v2h4v2h4v2h3v5h-3v2h-4v2h-4v2H6v2H2v1h-4v-1h-4v-2h-4v-2h-4v-2h-4v-2h-3Z'
				/>
				<path
					fill='var(--notice-deep)'
					d='M-20 31h3v-2h4v-2h4v-2H9v2h4v2h4v2h3v3h-3v2h-4v2H9v2H5v2H-5v-2h-4v-2h-4v-2h-4v-2h-3Z'
				/>
				<path
					fill='var(--notice-mid)'
					d='M-20 32h3v2h4v2h4v2h4v2H5v-2h4v-2h4v-2h4v-2h3v1h-2v2h-4v2h-4v2H6v2H2v1h-4v-1h-4v-2h-4v-2h-4v-2h-4v-2h-2Z'
				/>
				<path
					fill='var(--notice-ink)'
					d='M-16 30h32v3h-4v2H8v2H4v1h-8v-1h-4v-2h-4v-2h-4Z'
				/>
				<Disk y={26} />
				<Disk y={18} />
				<Disk y={10} />
				<path
					fill='var(--notice-ink)'
					d='M-15 10h1V9h2V8h2V7h3V6h4V5h6v1h4v1h3v1h2v1h2v1h1v2h-1v1h-2v1h-2v1H7v1H3v1h-6v-1h-4v-1h-3v-1h-2v-1h-2v-1h-1Z'
				/>
				<path
					fill='var(--notice-accent)'
					d='M-14 10h2V9h2V8h3V7h4V6h6v1h4v1h3v1h2v1h2v2h-2v1h-2v1H7v1H3v1h-6v-1h-4v-1h-3v-1h-2v-1h-2Z'
				/>
				<path
					fill='var(--notice-light)'
					d='M-14 10h2V9h2V8h3V7h4V6h6v1h-5v1h-4v1h-3v1h-2v2h2v1h2v1h4v1h-4v-1h-3v-1h-2v-1h-2Zm13 5h4v1h-4Z'
				/>
				<path fill='var(--notice-mid)' d='M-8 10h3V9H5v1h3v2H5v1H-5v-1h-3Z' />
				<path fill='var(--notice-shade)' d='M-8 10h3V9H5v1h3v1H4v-1h-8v1h-4Z' />
				<path fill='var(--notice-light)' d='M5 8h2v1H5Zm-7 4h4v1h-4Z' />
			</g>
			<Spark x={23} y={18} />
			<Spark x={69} y={10} />
			<path
				fill='var(--notice-light)'
				d='M30 6h1v3h-1Zm-1 1h3v1h-3Zm42 19h1v3h-1Zm-1 1h3v1h-3ZM26 33h1v1h-1Zm34-29h1v1h-1Z'
			/>
			<Badge mode={mode} />
		</svg>
	)
}
