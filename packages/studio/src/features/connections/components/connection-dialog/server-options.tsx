import { memo, useState, type ReactNode } from 'react'
import { Info, KeyRound, Layers, Lock, SquareTerminal, type LucideIcon } from 'lucide-react'
import { IconButton } from '@studio/shared/ui/icon-button'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import { Switch } from '@studio/shared/ui/switch'
import type { SslMode } from '../../types'
import { detect } from './detect'
import { fieldId, type BooleanKey } from './fields'
import { SSL_MODES, isServerEngine, nearestSslMode, type ServerEngine } from './model'
import { SSH_BODY_ID, SshFields } from './ssh-fields'
import { useDialog, useDialogStore } from './store-context'

const SSL_LABELS: Record<SslMode, string> = {
	disable: 'Disable',
	prefer: 'Prefer',
	require: 'Require',
	'verify-full': 'Verify full'
}

const POOLER_NOTE_ID = 'cd-pooler-note'

export const ServerOptions = memo(function ServerOptions() {
	const source = useDialog((state) => (isServerEngine(state.source) ? state.source : null))
	const isEdit = useDialog((state) => state.original !== null)
	if (!source) return null

	return (
		<div className='mt-(--cd-options) divide-y divide-border border-t border-border'>
			{source === 'mssql' ? (
				<SwitchRow name='trustCertificate' label='Trust server certificate' icon={Lock} />
			) : (
				<SslRow source={source} />
			)}
			<SshRow />
			{source === 'postgres' ? <PoolerRow /> : null}
			{isEdit ? (
				<SwitchRow
					name='clearSavedPassword'
					label='Forget the saved password'
					icon={KeyRound}
				/>
			) : null}
		</div>
	)
})

type RowProps = {
	icon: LucideIcon
	children: ReactNode
}

function Row({ icon: Icon, children }: RowProps) {
	return (
		<div className='flex min-h-(--cd-row) items-center gap-2.5 text-sm text-foreground/90'>
			<Icon aria-hidden='true' className='h-4 w-4 flex-none text-muted-foreground' />
			{children}
		</div>
	)
}

type SslProps = {
	source: ServerEngine
}

function SslRow({ source }: SslProps) {
	const store = useDialogStore()
	const mode = useDialog((state) => nearestSslMode(source, state.form.sslMode))
	const why = useDialog((state) => state.sslWhy)
	const isUnreadable = useDialog(
		(state) => state.form.useString && detect(state.form.connStr)?.kind !== 'url'
	)

	return (
		<Row icon={Lock}>
			<label htmlFor={fieldId('sslMode')}>SSL mode</label>
			<span className='ml-auto min-w-0 truncate text-xs text-muted-foreground'>{why}</span>
			<Select
				value={mode}
				disabled={isUnreadable}
				onValueChange={(value: SslMode) => store.getState().setField('sslMode', value)}
			>
				<SelectTrigger
					id={fieldId('sslMode')}
					className='h-[29px] w-auto min-w-[109px] flex-none gap-2 rounded-lg border-border bg-secondary/60 px-2.5 py-0 text-xs hover:bg-secondary'
				>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{SSL_MODES[source].map((value) => (
						<SelectItem key={value} value={value} className='text-xs'>
							{SSL_LABELS[value]}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</Row>
	)
}

type SwitchRowProps = {
	name: BooleanKey
	label: string
	icon: LucideIcon
	children?: ReactNode
	controls?: string
	onChange?: (checked: boolean) => void
}

function SwitchRow({ name, label, icon, children, controls, onChange }: SwitchRowProps) {
	const store = useDialogStore()
	const checked = useDialog((state) => state.form[name])
	const id = fieldId(name)

	return (
		<Row icon={icon}>
			<label htmlFor={id} className='cursor-pointer'>
				{label}
			</label>
			{children}
			<Switch
				id={id}
				checked={checked}
				aria-controls={controls}
				onCheckedChange={(value) => {
					store.getState().setField(name, value)
					onChange?.(value)
				}}
				className='ml-auto'
			/>
		</Row>
	)
}

function revealSshFields(isOn: boolean) {
	if (!isOn) return
	requestAnimationFrame(() => {
		document.getElementById(SSH_BODY_ID)?.scrollIntoView({ block: 'nearest' })
	})
}

function SshRow() {
	const isOn = useDialog((state) => state.form.sshOn)

	return (
		<div>
			<SwitchRow
				name='sshOn'
				label='SSH tunnel'
				icon={SquareTerminal}
				controls={SSH_BODY_ID}
				onChange={revealSshFields}
			/>
			{isOn ? <SshFields /> : null}
		</div>
	)
}

function PoolerRow() {
	const [isExplained, setIsExplained] = useState(false)

	return (
		<div>
			<SwitchRow name='pooler' label='Pooler-compatible mode' icon={Layers}>
				<IconButton
					label='About pooler-compatible mode'
					size='xs'
					aria-expanded={isExplained}
					aria-controls={POOLER_NOTE_ID}
					onClick={() => setIsExplained((shown) => !shown)}
					className='-ml-1.5 text-muted-foreground'
				>
					<Info />
				</IconButton>
			</SwitchRow>
			{isExplained ? (
				<p
					id={POOLER_NOTE_ID}
					ref={(element) => element?.scrollIntoView({ block: 'nearest' })}
					className='-mt-0.5 pb-3 pl-[26px] text-xs leading-relaxed text-muted-foreground'
				>
					Turns off prepared statements for transaction poolers such as PgBouncer and
					Supavisor.
				</p>
			) : null}
		</div>
	)
}
