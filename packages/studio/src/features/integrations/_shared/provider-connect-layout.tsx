import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { Check, Copy, ExternalLink, LogOut, PlugZap, RefreshCw } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { EmptyState } from '@studio/shared/ui/empty-state'
import {
	ProjectIllustration,
	SearchIllustration
} from '@studio/shared/ui/empty-state-illustrations'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import { toast } from '@studio/shared/ui/notifier'
import { SearchField } from '@studio/shared/ui/search-field'
import { selectionClass } from '@studio/shared/ui/selection'
import { Spinner } from '@studio/shared/ui/spinner'
import { cn } from '@studio/shared/utils/cn'
import { openProviderPage } from './open-provider-page'

const COPIED_FEEDBACK_MS = 1600

type CardProps = {
	title: string
	description: string
	action?: ReactNode
	error?: string | null
	children: ReactNode
}

function CardShell({
	title,
	status,
	action,
	error,
	children
}: Omit<CardProps, 'description'> & { status: ReactNode }) {
	return (
		<div className='min-h-0 space-y-4 border border-border/60 bg-card/35 p-4 shadow-sm'>
			<div className='flex items-start justify-between gap-3'>
				<div>
					<Label className='text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground'>
						{title}
					</Label>
					{status}
				</div>
				{action}
			</div>

			{error ? <ProviderAlert>{error}</ProviderAlert> : null}

			{children}
		</div>
	)
}

export function ProviderCard({ description, ...card }: CardProps) {
	return (
		<CardShell
			{...card}
			status={<p className='mt-1 text-xs text-subtle-foreground'>{description}</p>}
		/>
	)
}

type ConnectedCardProps = Omit<CardProps, 'description' | 'action'> & {
	accountLabel: string | null
	disconnectHint: string
	onDisconnect: () => Promise<void>
}

export function ProviderConnectedCard({
	accountLabel,
	disconnectHint,
	onDisconnect,
	...card
}: ConnectedCardProps) {
	return (
		<CardShell
			{...card}
			status={
				<p className='mt-1 flex items-center gap-1.5 text-xs text-subtle-foreground'>
					<Check className='h-3.5 w-3.5 shrink-0 text-success-text' />
					{accountLabel ? (
						<span>
							Connected as{' '}
							<span className='font-medium text-foreground'>{accountLabel}</span>
						</span>
					) : (
						<span>Connected</span>
					)}
				</p>
			}
			action={
				<Button
					type='button'
					variant='outline'
					onClick={() => void onDisconnect()}
					className='gap-2 border-border/70'
					title={disconnectHint}
				>
					<LogOut className='h-3.5 w-3.5' />
					Disconnect
				</Button>
			}
		/>
	)
}

export function ProviderAlert({ children }: { children: ReactNode }) {
	return (
		<p
			role='alert'
			className='border border-destructive-border bg-destructive-soft px-3 py-2 text-xs text-destructive-text'
		>
			{children}
		</p>
	)
}

type StepMessageProps = {
	message: string
	onRetry: () => Promise<void>
}

export function ProviderStepError({ message, onRetry }: StepMessageProps) {
	return (
		<div
			role='alert'
			className='flex items-start justify-between gap-3 border border-destructive-border bg-destructive-soft px-3 py-2 text-xs text-destructive-text'
		>
			<p className='min-w-0 flex-1 break-words'>{message}</p>
			<Button
				type='button'
				variant='outline'
				size='sm'
				onClick={() => void onRetry()}
				className='h-6 shrink-0 border-destructive-border px-2 text-xs text-destructive-text hover:bg-destructive-text/18'
			>
				Retry
			</Button>
		</div>
	)
}

export function ProviderStepEmpty({ message, onRetry }: StepMessageProps) {
	return (
		<div className='flex items-center justify-between gap-3 text-xs text-muted-foreground'>
			<p>{message}</p>
			<Button
				type='button'
				variant='outline'
				size='sm'
				onClick={() => void onRetry()}
				className='h-7 shrink-0 border-border/70 px-2 text-xs'
			>
				Retry
			</Button>
		</div>
	)
}

type TokenFormProps = {
	id: string
	label: string
	placeholder: string
	hint: ReactNode
	providerName: string
	tokensUrl: string
	linkLabel?: string
	value: string
	onChange: (value: string) => void
	onSubmit: () => Promise<void>
	isSubmitting: boolean
}

export function ProviderTokenForm({
	id,
	label,
	placeholder,
	hint,
	providerName,
	tokensUrl,
	linkLabel = 'Generate one',
	value,
	onChange,
	onSubmit,
	isSubmitting
}: TokenFormProps) {
	const [isCopied, setIsCopied] = useState(false)
	const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

	useEffect(() => () => clearTimeout(copyTimeoutRef.current), [])

	async function handleCopyUrl() {
		try {
			await navigator.clipboard.writeText(tokensUrl)
			setIsCopied(true)
			clearTimeout(copyTimeoutRef.current)
			copyTimeoutRef.current = setTimeout(() => setIsCopied(false), COPIED_FEEDBACK_MS)
		} catch (error) {
			toast.error('Could not copy URL', { description: tokensUrl })
			console.error(`Failed to copy ${tokensUrl}:`, error)
		}
	}

	return (
		<div className='space-y-2'>
			<div className='flex flex-wrap items-center justify-between gap-2'>
				<Label htmlFor={id} className='text-xs text-muted-foreground'>
					{label}
				</Label>
				<div className='flex flex-wrap items-center justify-end gap-x-2 gap-y-1'>
					<Button
						type='button'
						variant='quiet'
						size='inline'
						onClick={() => void openProviderPage(providerName, tokensUrl)}
					>
						{linkLabel}
						<ExternalLink />
					</Button>
					<span className='h-3 w-px bg-border/70' aria-hidden />
					<Button
						type='button'
						variant='quiet'
						size='inline'
						onClick={() => void handleCopyUrl()}
					>
						{isCopied ? <Check className='text-success-text' /> : <Copy />}
						<span aria-live='polite' className='min-w-[8.75rem]'>
							{isCopied ? 'Copied' : "Doesn't work? Copy URL here"}
						</span>
					</Button>
				</div>
			</div>
			<div className='flex gap-2'>
				<Input
					id={id}
					type='password'
					value={value}
					disabled={isSubmitting}
					onChange={(event) => onChange(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== 'Enter') return
						event.preventDefault()
						void onSubmit()
					}}
					placeholder={placeholder}
					autoComplete='off'
					className='h-9 bg-background/70'
				/>
				<Button
					type='button'
					onClick={() => void onSubmit()}
					disabled={isSubmitting || !value.trim()}
					className='shrink-0 gap-2'
				>
					{isSubmitting ? (
						<Spinner className='h-3.5 w-3.5' />
					) : (
						<PlugZap className='h-3.5 w-3.5' />
					)}
					Connect
				</Button>
			</div>
			<p className='text-xs text-subtle-foreground'>{hint}</p>
		</div>
	)
}

type RefreshButtonProps = {
	onRefresh: () => Promise<void>
	isLoading: boolean
	title: string
	className?: string
}

export function ProviderRefreshButton({
	onRefresh,
	isLoading,
	title,
	className
}: RefreshButtonProps) {
	return (
		<Button
			type='button'
			variant='outline'
			onClick={() => void onRefresh()}
			disabled={isLoading}
			className={cn('h-9 shrink-0 gap-1.5 border-border/70 px-3', className)}
			title={title}
		>
			<RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
			Refresh
		</Button>
	)
}

type ToolbarProps = {
	query: string
	onQueryChange: (query: string) => void
	searchLabel: string
	onRefresh: () => Promise<void>
	refreshTitle: string
	isLoading: boolean
	leading?: ReactNode
}

export function ProviderToolbar({
	query,
	onQueryChange,
	searchLabel,
	onRefresh,
	refreshTitle,
	isLoading,
	leading
}: ToolbarProps) {
	return (
		<div className='flex items-center gap-2'>
			{leading}
			<SearchField
				value={query}
				onChange={(event) => onQueryChange(event.target.value)}
				placeholder={searchLabel}
				className='bg-background/70'
			/>
			<ProviderRefreshButton
				onRefresh={onRefresh}
				isLoading={isLoading}
				title={refreshTitle}
			/>
		</div>
	)
}

export function ProviderLoading({ label, className }: { label: string; className?: string }) {
	return (
		<div
			className={cn('flex items-center gap-2 py-3 text-sm text-muted-foreground', className)}
		>
			<Spinner className='h-3.5 w-3.5' />
			{label}
		</div>
	)
}

type ListProps = {
	isLoading: boolean
	loadingLabel: string
	error: string | null
	onRetry: () => Promise<void>
	className?: string
	children: ReactNode
}

export function ProviderList({
	isLoading,
	loadingLabel,
	error,
	onRetry,
	className,
	children
}: ListProps) {
	return (
		<div className={cn('max-h-[min(18rem,36vh)] space-y-2 overflow-y-auto pr-1', className)}>
			{isLoading ? <ProviderLoading label={loadingLabel} /> : null}
			{error ? <ProviderStepError message={error} onRetry={onRetry} /> : null}
			{children}
		</div>
	)
}

type ListEmptyProps = {
	isFiltered: boolean
	title: string
	description: string
}

export function ProviderListEmpty({ isFiltered, title, description }: ListEmptyProps) {
	return (
		<EmptyState
			size='xs'
			headingLevel='h4'
			loop
			illustration={isFiltered ? <SearchIllustration /> : <ProjectIllustration />}
			title={isFiltered ? 'No matches' : title}
			description={isFiltered ? 'Try a different search term.' : description}
		/>
	)
}

type ModeCardProps = {
	label: string
	hint: string
	selected: boolean
	disabled: boolean
	onSelect: () => void
	size?: 'default' | 'sm'
}

export function ProviderModeCard({
	label,
	hint,
	selected,
	disabled,
	onSelect,
	size = 'default'
}: ModeCardProps) {
	const isSmall = size === 'sm'
	return (
		<button
			type='button'
			disabled={disabled}
			aria-pressed={selected}
			onClick={onSelect}
			className={cn(
				'border px-3 py-2 text-left transition-colors focus-visible:bg-focus active:bg-focus-strong',
				selectionClass(selected),
				isSmall && !selected && 'text-muted-foreground'
			)}
		>
			<span className={cn('block font-medium', isSmall ? 'text-xs' : 'text-sm')}>
				{label}
			</span>
			<span className={cn('block text-muted-foreground', isSmall ? 'text-2xs' : 'text-xs')}>
				{hint}
			</span>
		</button>
	)
}

export function ProviderActionBar({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
	return (
		<div
			{...props}
			className={cn(
				'sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-border/60 bg-card/95 px-4 py-3 shadow-[0_-18px_32px_-28px_hsl(var(--foreground)/0.45)]',
				className
			)}
		/>
	)
}

type CreateButtonProps = {
	label: string
	isBuilding: boolean
	disabled?: boolean
	onCreate: () => void
}

export function ProviderCreateButton({
	label,
	isBuilding,
	disabled = false,
	onCreate
}: CreateButtonProps) {
	return (
		<Button
			type='button'
			onClick={onCreate}
			disabled={disabled || isBuilding}
			className='shrink-0 gap-2'
		>
			{isBuilding ? <Spinner className='h-3.5 w-3.5' /> : <PlugZap className='h-3.5 w-3.5' />}
			{label}
		</Button>
	)
}
