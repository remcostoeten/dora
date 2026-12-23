import { memo } from 'react'
import { Link2, Rows2 } from 'lucide-react'
import { SegmentedControl } from '@studio/shared/ui/segmented-control'
import { SupportBadge } from '../support-badge'
import type { NewConnection } from './connection-mapping'
import { NameField, Note } from './fields'
import { ProviderFlow } from './provider-flow'
import { ServerForm } from './server-form'
import { ServerOptions } from './server-options'
import { FileForm, LibsqlForm, ManagedNote } from './simple-forms'
import { getSource, isIntegration } from './sources'
import { kindOfSource } from './store'
import { useDialog, useDialogStore } from './store-context'

export const DETAILS_ID = 'cd-details'

const MODES = [
	{ value: 'fields', label: 'Fields', icon: <Rows2 className='h-3.5 w-3.5' /> },
	{ value: 'url', label: 'URL', icon: <Link2 className='h-3.5 w-3.5' /> }
] as const

type Props = {
	onProviderComplete: (connection: NewConnection) => void | Promise<void>
}

export function DetailsPane({ onProviderComplete }: Props) {
	const store = useDialogStore()
	const source = useDialog((state) => state.source)
	const kind = useDialog((state) => kindOfSource(state.source, state.original))

	return (
		<section
			aria-labelledby='cd-engine'
			onPointerDown={() => store.getState().setRailOpen(false)}
			className='flex min-h-0 min-w-0 flex-1 flex-col'
		>
			<div
				id={DETAILS_ID}
				className='min-h-0 flex-1 overflow-y-auto px-(--cd-pad) pb-3.5 pt-(--cd-top) scrollbar-thin'
			>
				<Heading />
				<AlertSlot />
				{kind === 'provider' && isIntegration(source) ? (
					<ProviderFlow provider={source} onComplete={onProviderComplete} />
				) : (
					<div className='grid min-w-0 gap-(--cd-gap)'>
						<NameField />
						{kind === 'server' ? <ServerForm /> : null}
						{kind === 'file' ? <FileForm /> : null}
						{kind === 'libsql' ? <LibsqlForm /> : null}
						{kind === 'managed' ? <ManagedNote /> : null}
					</div>
				)}
				{kind === 'server' ? <ServerOptions /> : null}
			</div>
			<TestFailure />
		</section>
	)
}

const Heading = memo(function Heading() {
	const store = useDialogStore()
	const source = useDialog((state) => state.source)
	const via = useDialog((state) => state.via)
	const useString = useDialog((state) => state.form.useString)
	const isServer = useDialog((state) => kindOfSource(state.source, state.original) === 'server')
	const { name, icon, support } = getSource(source)

	return (
		<div className='mb-(--cd-heading) flex min-h-[34px] flex-wrap items-center gap-[11px]'>
			<span aria-hidden='true' className='flex-none [&_svg]:size-[30px]'>
				{icon}
			</span>
			<h2 id='cd-engine' className='text-xl font-semibold tracking-tight'>
				{name}
			</h2>
			<SupportBadge engine={support} />
			{via ? <span className='text-xs text-muted-foreground'>via {via}</span> : null}
			{isServer ? (
				<div className='ml-auto'>
					<SegmentedControl
						label='Connection input'
						value={useString ? 'url' : 'fields'}
						options={MODES}
						onChange={(value) => store.getState().setUseString(value === 'url')}
					/>
				</div>
			) : null}
		</div>
	)
})

const AlertSlot = memo(function AlertSlot() {
	const alert = useDialog((state) => state.alert)
	if (!alert) return null
	return (
		<Note tone='error' className='mb-(--cd-gap)'>
			{alert}
		</Note>
	)
})

const TestFailure = memo(function TestFailure() {
	const message = useDialog((state) =>
		state.test.name === 'error' && !state.testStale ? state.test.message : null
	)
	if (!message) return null
	return (
		<div className='flex-none border-t border-border px-(--cd-pad) py-3.5'>
			<Note tone='error' className='max-h-32 overflow-y-auto scrollbar-thin'>
				<code className='block break-words font-mono text-xs leading-relaxed text-destructive-text'>
					{message}
				</code>
			</Note>
		</div>
	)
})
