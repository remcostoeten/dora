import { memo, useMemo, useRef } from 'react'
import { Textarea } from '@studio/shared/ui/textarea'
import { cn } from '@studio/shared/utils/cn'
import { FIELD_CLASS, FieldMessage, LABEL_CLASS, fieldId } from './fields'
import { useDialog, useDialogStore, useFocusRequest } from './store-context'
import { tokenizeUrl, type UrlTokenKind } from './url-tokens'

const TOKEN_CLASS: Record<UrlTokenKind, string> = {
	scheme: 'text-[color-mix(in_srgb,var(--color-orange-500)_70%,hsl(var(--foreground)))]',
	user: 'text-[color-mix(in_srgb,var(--color-emerald-500)_65%,hsl(var(--foreground)))]',
	password: 'text-[color-mix(in_srgb,var(--color-rose-500)_60%,hsl(var(--foreground)))]',
	host: 'text-foreground',
	port: 'text-[color-mix(in_srgb,var(--color-amber-500)_70%,hsl(var(--foreground)))]',
	database: 'text-[color-mix(in_srgb,var(--color-teal-500)_65%,hsl(var(--foreground)))]',
	param: 'text-foreground/70',
	value: 'text-[color-mix(in_srgb,var(--color-amber-500)_70%,hsl(var(--foreground)))]',
	punctuation: 'text-muted-foreground',
	plain: 'text-foreground'
}

const URL_TEXT = 'px-[11px] py-[7px] font-mono text-xs leading-5 whitespace-pre-wrap break-all'

type Props = {
	name: 'connStr' | 'url'
	label: string
	placeholder: string
}

export const UrlField = memo(function UrlField({ name, label, placeholder }: Props) {
	const store = useDialogStore()
	const value = useDialog((state) => state.form[name])
	const error = useDialog((state) => state.errors[name])
	const tokens = useMemo(() => tokenizeUrl(value), [value])
	const ref = useRef<HTMLTextAreaElement>(null)
	useFocusRequest(name, ref)
	const id = fieldId(name)

	function change(text: string) {
		store.getState().setField(name, name === 'url' ? text.replace(/[\r\n]+/g, '') : text)
	}

	return (
		<div className='min-w-0'>
			<label htmlFor={id} className={LABEL_CLASS}>
				{label}
			</label>
			<div className='relative'>
				<Textarea
					ref={ref}
					id={id}
					value={value}
					rows={1}
					placeholder={placeholder}
					autoComplete='off'
					spellCheck={false}
					aria-invalid={error ? true : undefined}
					aria-describedby={`${id}-msg`}
					onChange={(event) => change(event.target.value)}
					className={cn(
						FIELD_CLASS,
						URL_TEXT,
						'absolute inset-0 h-full resize-none overflow-hidden text-transparent caret-foreground selection:text-transparent'
					)}
				/>
				<div
					aria-hidden='true'
					className={cn(
						URL_TEXT,
						'pointer-events-none relative min-h-[var(--cd-field)] border border-transparent'
					)}
				>
					{tokens.map((token, index) => (
						<span key={index} className={TOKEN_CLASS[token.kind]}>
							{token.text}
						</span>
					))}
					{value ? '\u200b' : <span className='invisible'>{placeholder}</span>}
				</div>
			</div>
			<FieldMessage id={`${id}-msg`} error={error} help={null} />
		</div>
	)
})
