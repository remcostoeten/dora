import type { ReactNode } from 'react'
import { parseReleaseNotes } from './update-policy'

type Props = {
	notes?: string
}

// Splits on **bold**, `code` and [text](url) so each part can be rendered on its own.
const INLINE_MARKDOWN = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g
const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/

function renderInline(text: string): ReactNode[] {
	return text
		.split(INLINE_MARKDOWN)
		.filter(Boolean)
		.map((part, index) => {
			if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
				return (
					<strong key={index} className='font-semibold text-foreground'>
						{renderInline(part.slice(2, -2))}
					</strong>
				)
			}
			if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
				return (
					<code
						key={index}
						className='rounded bg-muted px-1 py-px font-mono text-[11.5px] text-foreground'
					>
						{part.slice(1, -1)}
					</code>
				)
			}
			const link = LINK.exec(part)
			if (link) {
				return (
					<a
						key={index}
						href={link[2]}
						target='_blank'
						rel='noreferrer'
						className='text-foreground underline underline-offset-2'
					>
						{link[1]}
					</a>
				)
			}
			return part
		})
}

export function ReleaseNotes({ notes }: Props) {
	const items = parseReleaseNotes(notes)
	if (items.length === 0) return null
	return (
		<ul className='flex flex-col gap-1.5'>
			{items.map((item) => (
				<li
					key={item}
					className="relative pl-3.5 text-[12.5px] leading-snug text-secondary-foreground before:absolute before:left-0.5 before:top-[7px] before:h-1 before:w-1 before:rounded-full before:bg-muted-foreground before:content-['']"
				>
					{renderInline(item)}
				</li>
			))}
		</ul>
	)
}
