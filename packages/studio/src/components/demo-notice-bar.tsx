import { FlaskConical, X } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useIsTauri } from '@studio/core/data-provider'
import { IconButton } from '@studio/shared/ui/icon-button'

const DISMISS_KEY = 'dora_demo_notice_dismissed_v2'

function wasDismissed(): boolean {
	if (typeof window === 'undefined') return false
	try {
		return window.sessionStorage.getItem(DISMISS_KEY) === 'true'
	} catch {
		return false
	}
}

export function DemoNoticeBar() {
	const isTauri = useIsTauri()
	const [dismissed, setDismissed] = useState(() => wasDismissed())

	const handleClose = useCallback(() => {
		setDismissed(true)
		try {
			window.sessionStorage.setItem(DISMISS_KEY, 'true')
		} catch {}
	}, [])

	if (isTauri || dismissed) return null

	return (
		<div className='flex shrink-0 items-center gap-2 border-b border-warning-border bg-warning-soft px-4 py-1.5 text-xs text-warning-text'>
			<FlaskConical className='h-3.5 w-3.5 shrink-0' />
			<span className='min-w-0 flex-1'>
				<span className='font-semibold'>Demo view</span>: the PostgreSQL demos run real
				Postgres in your browser, and their edits reset when you reload. Connections and
				providers are simulated.
			</span>
			<IconButton
				label='Dismiss demo notice'
				size='xs'
				onClick={handleClose}
				className='h-5 w-5 shrink-0 rounded-full text-warning-text hover:bg-warning-text/18 hover:text-warning-text focus-visible:text-warning-text [&_svg]:size-3'
			>
				<X />
			</IconButton>
		</div>
	)
}
