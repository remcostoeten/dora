import { FolderOpen } from 'lucide-react'
import { DesktopOnlyButton } from '@studio/core/platform'

type Props = {
	label: string
	onClick: () => void
}

export function BrowseButton({ label, onClick }: Props) {
	return (
		<DesktopOnlyButton
			type='button'
			variant='secondary'
			title={label}
			desktopHint='Desktop only'
			onClick={onClick}
			className='h-[var(--cd-field)] shrink-0 gap-1.5 rounded-lg border border-border px-3'
		>
			<FolderOpen className='h-3.5 w-3.5' />
			Browse
		</DesktopOnlyButton>
	)
}
