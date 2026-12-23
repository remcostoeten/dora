import { memo, useCallback, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Check, Eye, EyeOff, Info } from 'lucide-react'
import { IconButton } from '@studio/shared/ui/icon-button'
import { Textarea } from '@studio/shared/ui/textarea'
import { cn } from '@studio/shared/utils/cn'
import { effectiveName } from './store'
import { useDialog, useDialogStore, useFocusRequest } from './store-context'
import type { FormKey, FormState } from './model'
import { suggestName } from './connection-mapping'

type StringKey = Exclude<
	{ [Key in FormKey]: FormState[Key] extends string ? Key : never }[FormKey],
	'sslMode' | 'sshAuth'
>
export type BooleanKey = {
	[Key in FormKey]: FormState[Key] extends boolean ? Key : never
}[FormKey]

export const FIELD_CLASS =
	'h-[var(--cd-field)] w-full min-w-0 rounded-lg border border-border bg-background px-[11px] text-sm outline-none transition-colors duration-150 placeholder:text-subtle-foreground hover:bg-secondary/60 focus-visible:bg-accent aria-[invalid=true]:border-destructive-border aria-[invalid=true]:bg-destructive-soft'

export const LABEL_CLASS = 'mb-1.5 flex items-center gap-2 text-xs font-medium text-foreground/85'

export function fieldId(name: string): string {
	return `cd-${name}`
}

type TextProps = {
	name: StringKey
	label: string
	optional?: boolean
	help?: ReactNode
	mono?: boolean
	secret?: boolean
	multiline?: boolean
	placeholder?: string
	inputMode?: 'numeric'
	suffix?: ReactNode
	className?: string
}

export const TextField = memo(function TextField({
	name,
	label,
	optional,
	help,
	mono,
	secret,
	multiline,
	placeholder,
	inputMode,
	suffix,
	className
}: TextProps) {
	const store = useDialogStore()
	const value = useDialog((state) => state.form[name])
	const error = useDialog((state) => state.errors[name])
	const [revealed, setRevealed] = useState(false)
	const elementRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
	const setElement = useCallback((element: HTMLInputElement | HTMLTextAreaElement | null) => {
		elementRef.current = element
	}, [])
	useFocusRequest(name, elementRef)

	const id = fieldId(name)
	const common = {
		id,
		value,
		placeholder,
		autoComplete: 'off',
		spellCheck: false,
		'aria-invalid': error ? true : undefined,
		'aria-describedby': `${id}-msg`,
		className: cn(FIELD_CLASS, mono && 'font-mono text-xs', secret && 'pr-11'),
		onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
			store.getState().setField(name, event.target.value)
	}

	return (
		<div className={cn('min-w-0', className)}>
			<label htmlFor={id} className={LABEL_CLASS}>
				{label}
				{optional ? (
					<span className='font-normal text-muted-foreground'>Optional</span>
				) : null}
			</label>
			<div className='relative flex gap-2'>
				{multiline ? (
					<Textarea
						{...common}
						ref={setElement}
						rows={2}
						className={cn(
							common.className,
							'field-sizing-content h-auto min-h-[var(--cd-field)] max-h-[105px] resize-none py-[7px] leading-5 break-all'
						)}
					/>
				) : (
					<input
						{...common}
						ref={setElement}
						type={secret && !revealed ? 'password' : 'text'}
						inputMode={inputMode}
					/>
				)}
				{secret ? (
					<IconButton
						size='sm'
						label={`${revealed ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
						onClick={() => setRevealed((shown) => !shown)}
						className='absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground active:scale-100'
					>
						{revealed ? <EyeOff /> : <Eye />}
					</IconButton>
				) : null}
				{suffix}
			</div>
			<FieldMessage id={`${id}-msg`} error={error} help={help} />
		</div>
	)
})

type MessageProps = {
	id: string
	error: string | undefined
	help: ReactNode
}

function FieldMessage({ id, error, help }: MessageProps) {
	if (error) {
		return (
			<p id={id} className='mt-1.5 flex items-center gap-1.5 text-xs text-destructive-text'>
				<AlertCircle className='h-3 w-3 flex-none' />
				{error}
			</p>
		)
	}
	return (
		<p id={id} className={cn('mt-1.5 text-xs text-muted-foreground', !help && 'hidden')}>
			{help}
		</p>
	)
}

export const NameField = memo(function NameField() {
	const store = useDialogStore()
	const value = useDialog(effectiveName)
	const placeholder = useDialog((state) =>
		state.source ? suggestName(state.source, state.form, state.via) : ''
	)
	const error = useDialog((state) => state.errors.name)
	const ref = useRef<HTMLInputElement>(null)
	useFocusRequest('name', ref)

	return (
		<div>
			<label htmlFor={fieldId('name')} className={LABEL_CLASS}>
				Connection name
			</label>
			<input
				ref={ref}
				id={fieldId('name')}
				value={value}
				placeholder={placeholder || 'e.g. shop-prod'}
				autoComplete='off'
				spellCheck={false}
				aria-invalid={error ? true : undefined}
				aria-describedby={`${fieldId('name')}-msg`}
				onChange={(event) => store.getState().setName(event.target.value)}
				className={FIELD_CLASS}
			/>
			<FieldMessage id={`${fieldId('name')}-msg`} error={error} help={null} />
		</div>
	)
})

type NoteProps = {
	tone: 'info' | 'error' | 'ok'
	children: ReactNode
	className?: string
}

const NOTE_TONE = {
	info: 'border-info-border bg-info-soft [&>svg]:text-info-text',
	error: 'border-destructive-border bg-destructive-soft [&>svg]:text-destructive-text',
	ok: 'border-success-border bg-success-soft [&>svg]:text-success-text'
} as const

export function Note({ tone, children, className }: NoteProps) {
	const Icon = tone === 'info' ? Info : tone === 'error' ? AlertCircle : Check
	return (
		<div
			role={tone === 'error' ? 'alert' : undefined}
			className={cn(
				'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed',
				NOTE_TONE[tone],
				className
			)}
		>
			<Icon className='mt-0.5 h-4 w-4 flex-none' />
			<div className='min-w-0 flex-1'>{children}</div>
		</div>
	)
}
