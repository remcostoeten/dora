import { memo } from 'react'
import { ChevronDown, Plug } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { DialogDescription, DialogTitle } from '@studio/shared/ui/dialog'
import { Kbd } from './kbd'
import { RAIL_ID } from './source-rail'
import { useDialog, useDialogStore } from './store-context'

export const SOURCES_TOGGLE_ID = 'cd-sources-toggle'

export const ConnectionDialogHeader = memo(function ConnectionDialogHeader() {
	const isEdit = useDialog((state) => state.original !== null)

	return (
		<header className='flex h-(--cd-title) flex-none items-center gap-[11px] border-b border-border bg-card pl-[22px] pr-12 @max-2xl:pl-4'>
			<Plug
				aria-hidden='true'
				className='h-[19px] w-[19px] flex-none text-foreground/85 @max-2xl:hidden'
			/>
			<DialogTitle className='text-base font-semibold tracking-tight'>
				{isEdit ? 'Edit connection' : 'New connection'}
			</DialogTitle>
			<DialogDescription className='sr-only'>
				{isEdit
					? 'Change the details of this saved connection.'
					: 'Choose a source and enter its details, or paste a connection URL.'}
			</DialogDescription>
			{isEdit ? null : <SourcesToggle />}
			<Kbd className='ml-auto font-sans @max-2xl:hidden'>Esc</Kbd>
		</header>
	)
})

function SourcesToggle() {
	const store = useDialogStore()
	const isOpen = useDialog((state) => state.railOpen)

	return (
		<Button
			id={SOURCES_TOGGLE_ID}
			type='button'
			variant='secondary'
			size='sm'
			aria-expanded={isOpen}
			aria-controls={RAIL_ID}
			onClick={() => {
				if (isOpen) store.getState().setRailOpen(false)
				else store.getState().focusSearch()
			}}
			className='hidden h-7 gap-1.5 px-2 @max-2xl:inline-flex'
		>
			Sources
			<ChevronDown className='size-3.5' />
		</Button>
	)
}
