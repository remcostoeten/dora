import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { DialogFooter } from '@studio/shared/ui/dialog'
import { isCleanImport, type ImportCounts, type ImportSummary } from '../utils/row-import'

type ProgressProps = {
	progress: ImportCounts
	isCancelling: boolean
	onCancel: () => void
	/** Hides the dialog while the last write is still on its way. A toast reports the result. */
	onClose: () => void
}

export function RowImportProgress({
	progress,
	isCancelling,
	onCancel,
	onClose
}: ProgressProps) {
	const { saved, failed, unknown, notAttempted } = progress
	const processed = saved + failed + unknown
	const total = processed + notAttempted
	const percent = total === 0 ? 100 : Math.round((processed / total) * 100)
	const details = [
		`${saved} saved`,
		failed > 0 && `${failed} failed`,
		unknown > 0 && `${unknown} unknown`
	].filter(Boolean)

	return (
		<div className='flex flex-col gap-4 py-6'>
			<p className='text-sm text-center' aria-live='polite'>
				{isCancelling
					? 'Cancelling after the current write...'
					: `Inserting ${total} row${total === 1 ? '' : 's'}...`}
			</p>
			<div
				role='progressbar'
				aria-label='Rows processed'
				aria-valuenow={percent}
				aria-valuemin={0}
				aria-valuemax={100}
				className='w-full bg-muted rounded-full h-2'
			>
				<div
					className='bg-primary h-2 rounded-full transition-all'
					style={{ width: `${percent}%` }}
				/>
			</div>
			<p className='text-xs text-center text-muted-foreground'>
				{percent}% ({details.join(', ')})
			</p>
			<DialogFooter>
				<Button variant='outline' onClick={isCancelling ? onClose : onCancel}>
					{isCancelling ? 'Close' : 'Cancel'}
				</Button>
			</DialogFooter>
		</div>
	)
}

function getHeading(action: string, summary: ImportSummary): string {
	if (summary.wasCancelled) return `${action} cancelled`
	if (summary.notAttempted > 0) return `${action} stopped after an error`
	return isCleanImport(summary) ? `${action} finished` : `${action} finished with errors`
}

type SummaryProps = {
	action: 'Import' | 'Seeding'
	summary: ImportSummary
	children: ReactNode
}

export function RowImportSummary({ action, summary, children }: SummaryProps) {
	const { saved, failed, unknown, notAttempted, errors, errorCount } = summary
	const hiddenErrorCount = errorCount - errors.length
	const counts = [
		{ label: 'Saved', count: saved },
		{ label: 'Failed', count: failed },
		{ label: 'Unknown', count: unknown },
		{ label: 'Not attempted', count: notAttempted }
	]

	return (
		<div className='flex flex-col gap-4 py-4'>
			<p className='text-sm font-medium'>{getHeading(action, summary)}</p>
			<dl className='grid grid-cols-2 gap-2 text-xs sm:grid-cols-4'>
				{counts.map(({ label, count }) => (
					<div key={label} className='rounded border px-3 py-2'>
						<dt className='text-muted-foreground'>{label}</dt>
						<dd className='text-sm font-mono font-medium'>{count}</dd>
					</div>
				))}
			</dl>
			{unknown > 0 && (
				<p className='text-xs text-warning-text flex gap-1.5 items-start'>
					<AlertTriangle className='h-3.5 w-3.5 shrink-0 mt-0.5' />
					The database did not confirm {unknown} row{unknown === 1 ? '' : 's'}. Check the
					table before you add {unknown === 1 ? 'it' : 'them'} again.
				</p>
			)}
			{errorCount > 0 && (
				<details className='text-xs' open>
					<summary className='cursor-pointer text-warning-text'>
						{errorCount} error{errorCount === 1 ? '' : 's'}
					</summary>
					<ul className='mt-2 space-y-1 font-mono max-h-48 overflow-y-auto'>
						{errors.map((error) => (
							<li key={error} className='text-destructive-text'>
								{error}
							</li>
						))}
						{hiddenErrorCount > 0 && (
							<li className='text-muted-foreground'>And {hiddenErrorCount} more.</li>
						)}
					</ul>
				</details>
			)}
			<DialogFooter>{children}</DialogFooter>
		</div>
	)
}
