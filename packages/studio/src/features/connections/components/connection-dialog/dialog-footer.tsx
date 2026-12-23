import { memo, useEffect, useRef } from 'react'
import { Check, Zap } from 'lucide-react'
import { useIsTauri } from '@studio/core/data-provider'
import { formatShortcut, useEffectiveShortcuts, type ShortcutName } from '@studio/core/shortcuts'
import { Button } from '@studio/shared/ui/button'
import { Spinner } from '@studio/shared/ui/spinner'
import { cn } from '@studio/shared/utils/cn'
import { Kbd } from './kbd'
import { isBrowserReachable, isTestedOrUnchanged, kindOfSource } from './store'
import { useDialog, useDialogStore, useFocusRequest } from './store-context'

type Props = {
	onCancel: () => void
}

const ACTION_CLASS = 'h-9 rounded-lg px-3.5'

const SECONDARY_CLASS = cn(
	ACTION_CLASS,
	'border border-border bg-secondary/60 hover:bg-secondary focus-visible:bg-focus'
)

const STATUS_CLASS =
	'flex min-w-0 items-center gap-[7px] text-xs text-muted-foreground @max-2xl:order-last @max-2xl:w-full'

function useComboLabel(name: ShortcutName): string {
	const { combo } = useEffectiveShortcuts()[name]
	return formatShortcut(typeof combo === 'string' ? combo : combo[0])
}

function useCanTest(): boolean {
	const isReachable = useDialog(isBrowserReachable)
	return useIsTauri() || isReachable
}

export const ConnectionDialogFooter = memo(function ConnectionDialogFooter({ onCancel }: Props) {
	const kind = useDialog((state) => kindOfSource(state.source, state.original))
	const isConfirming = useDialog((state) => state.confirmSave)

	return (
		<footer className='flex min-h-(--cd-foot) flex-none items-center gap-2.5 border-t border-border bg-card px-[22px] @max-2xl:flex-wrap @max-2xl:px-3 @max-2xl:py-2.5'>
			{isConfirming ? (
				<ConfirmActions />
			) : (
				<>
					{kind === 'provider' ? null : <TestButton />}
					{kind === 'provider' ? null : <StatusCaption />}
					<Button
						type='button'
						variant='ghost'
						className={cn(ACTION_CLASS, 'ml-auto')}
						onClick={onCancel}
					>
						Cancel
					</Button>
					{kind === 'provider' ? null : <SaveButton />}
				</>
			)}
		</footer>
	)
})

const TestButton = memo(function TestButton() {
	const store = useDialogStore()
	const canTest = useCanTest()
	const isTesting = useDialog((state) => state.test.name === 'testing')
	const isNext = useDialog((state) => !isTestedOrUnchanged(state)) && canTest && !isTesting
	const hasPassed = useDialog((state) => state.test.name === 'success' && !state.testStale)
	const nextCombo = useComboLabel('connectionNextStep')
	const testCombo = useComboLabel('connectionTest')
	const ref = useRef<HTMLButtonElement>(null)
	useFocusRequest('test-btn', ref)

	useEffect(() => {
		if (hasPassed && document.activeElement === ref.current) {
			store.getState().requestFocus('save-btn')
		}
	}, [hasPassed, store])

	return (
		<Button
			ref={ref}
			type='button'
			variant='secondary'
			aria-disabled={isTesting}
			title={`Test connection (${testCombo})`}
			className={cn(SECONDARY_CLASS, isTesting && 'opacity-60')}
			onClick={() => {
				if (!isTesting) void store.getState().runTest()
			}}
		>
			<Zap />
			Test connection
			{isNext ? <Kbd className='ml-1 @max-2xl:hidden'>{nextCombo}</Kbd> : null}
		</Button>
	)
})

const StatusCaption = memo(function StatusCaption() {
	const test = useDialog((state) => state.test)
	const stale = useDialog((state) => state.testStale)
	const canTest = useCanTest()

	let text = 'Not tested'
	let tone = ''
	if (test.name === 'testing') {
		text = 'Testing…'
	} else if (stale) {
		text = 'Changed since last test'
	} else if (test.name === 'success') {
		text = `Connected in ${test.ms} ms${test.engine ? ` · ${test.engine}` : ''}`
		tone = 'text-success-text'
	} else if (test.name === 'error') {
		text = "Couldn't connect"
		tone = 'text-destructive-text'
	} else if (test.name === 'desktop-only' || !canTest) {
		text = 'Testing needs the desktop app'
	}
	const hasPassed = test.name === 'success' && !stale

	return (
		<span role='status' className={cn(STATUS_CLASS, tone)}>
			{test.name === 'testing' ? (
				<Spinner className='h-3 w-3 flex-none' />
			) : hasPassed ? (
				<Check aria-hidden='true' className='h-[15px] w-[15px] flex-none' />
			) : (
				<span
					aria-hidden='true'
					className='h-1.5 w-1.5 flex-none rounded-full bg-current opacity-75'
				/>
			)}
			<span className='truncate'>{text}</span>
		</span>
	)
})

const SaveButton = memo(function SaveButton() {
	const store = useDialogStore()
	const saving = useDialog((state) => state.saving)
	const isEdit = useDialog((state) => state.original !== null)
	const isNext = useDialog(isTestedOrUnchanged)
	const combo = useComboLabel(isNext ? 'connectionNextStep' : 'connectionConnect')
	const ref = useRef<HTMLButtonElement>(null)
	useFocusRequest('save-btn', ref)

	return (
		<Button
			ref={ref}
			type='button'
			disabled={saving}
			className={cn(ACTION_CLASS, 'gap-3')}
			onClick={() => void store.getState().save()}
		>
			{saving ? (
				<>
					<Spinner className='h-3.5 w-3.5' />
					Saving…
				</>
			) : (
				<>
					{isEdit ? 'Save changes' : 'Save and connect'}
					<kbd className='rounded-sm border border-primary-foreground/25 px-1 font-mono text-2xs text-primary-foreground/65 @max-2xl:hidden'>
						{combo}
					</kbd>
				</>
			)}
		</Button>
	)
})

const ConfirmActions = memo(function ConfirmActions() {
	const store = useDialogStore()
	const canTest = useCanTest()
	const primaryRef = useRef<HTMLButtonElement>(null)
	useFocusRequest('confirm-primary', primaryRef)

	return (
		<div
			role='group'
			aria-label='Save without a passing test?'
			className='flex min-w-0 flex-1 items-center gap-2.5 @max-2xl:flex-wrap'
		>
			{canTest ? (
				<Button
					type='button'
					variant='secondary'
					className={SECONDARY_CLASS}
					onClick={() => void store.getState().saveAnyway()}
				>
					Save anyway
				</Button>
			) : null}
			<span className={STATUS_CLASS}>
				{canTest ? 'Save without a passing test?' : 'Testing needs the desktop app'}
			</span>
			<Button
				type='button'
				variant='ghost'
				className={cn(ACTION_CLASS, 'ml-auto')}
				onClick={() => store.getState().cancelConfirm()}
			>
				Back
			</Button>
			<Button
				ref={primaryRef}
				type='button'
				className={ACTION_CLASS}
				onClick={() =>
					void (canTest ? store.getState().testAndSave() : store.getState().saveAnyway())
				}
			>
				{canTest ? 'Test and save' : 'Save untested'}
			</Button>
		</div>
	)
})
