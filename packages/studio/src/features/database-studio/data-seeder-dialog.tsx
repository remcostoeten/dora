import { useState } from 'react'
import {
	generateData,
	type GeneratedRow,
	type ReferencedValuesLoader
} from '@studio/core/data-generation/generator'
import type { ColumnDefinition } from './types'
import { RowImportProgress, RowImportSummary } from './components/row-import-status'
import { useRowImport, type RowImporter } from './hooks/use-row-import'
import { isCleanImport } from './utils/row-import'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle
} from '@studio/shared/ui/dialog'
import { Button } from '@studio/shared/ui/button'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow
} from '@studio/shared/ui/table'
import { Sparkles } from 'lucide-react'
import { useToast } from '@studio/shared/ui/use-toast'
import { cn } from '@studio/shared/utils/cn'

const MIN_ROWS = 1
const MAX_ROWS = 1000

type Props = {
	open: boolean
	onOpenChange: (open: boolean) => void
	tableName: string
	columns: ColumnDefinition[]
	loadReferencedValues: ReferencedValuesLoader
	onImport: RowImporter
}

export function DataSeederDialog({
	open,
	onOpenChange,
	tableName,
	columns,
	loadReferencedValues,
	onImport
}: Props) {
	const [rowCountText, setRowCountText] = useState('50')
	const [stopOnError, setStopOnError] = useState(false)
	const [previewData, setPreviewData] = useState<GeneratedRow[]>([])
	const { progress, isCancelling, summary, start, cancel, clearSummary } = useRowImport(onImport)
	const [generateError, setGenerateError] = useState<string | null>(null)
	const [isGenerating, setIsGenerating] = useState(false)
	const { toast } = useToast()

	const rowCount = Number(rowCountText)
	const isRowCountValid =
		Number.isInteger(rowCount) && rowCount >= MIN_ROWS && rowCount <= MAX_ROWS

	async function generate(count: number): Promise<GeneratedRow[] | null> {
		setGenerateError(null)
		setIsGenerating(true)
		try {
			return await generateData(columns, count, loadReferencedValues)
		} catch (error) {
			setGenerateError(error instanceof Error ? error.message : String(error))
			return null
		} finally {
			setIsGenerating(false)
		}
	}

	async function handlePreview() {
		const data = await generate(5)
		if (data) setPreviewData(data)
	}

	function handleOpenChange(isOpen: boolean) {
		if (progress && !isCancelling) {
			cancel()
			return
		}
		onOpenChange(isOpen)
	}

	async function handleGenerate() {
		if (!isRowCountValid) return
		const rows = await generate(rowCount)
		if (!rows) return
		const result = await start({
			total: rows.length,
			readRows: (from, to) =>
				rows
					.slice(from, to)
					.map((values, index) => ({ position: from + index + 1, values })),
			unit: 'Row',
			stopOnError
		})
		if (!isCleanImport(result)) return
		toast({
			title: 'Data generated',
			description: `Added ${result.saved} row${result.saved === 1 ? '' : 's'} to ${tableName}`
		})
		onOpenChange(false)
	}

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent className='max-w-3xl'>
				<DialogHeader>
					<DialogTitle>Seed data</DialogTitle>
					<DialogDescription>
						Add made-up rows to{' '}
						<span className='font-mono font-bold'>{tableName}</span> based on its column
						names and types.
					</DialogDescription>
				</DialogHeader>

				{!progress && !summary && (
					<>
						<div className='grid gap-4 py-4'>
							<div className='grid grid-cols-4 items-center gap-4'>
								<Label htmlFor='row-count' className='text-right'>
									Row Count
								</Label>
								<Input
									id='row-count'
									type='number'
									value={rowCountText}
									onChange={(e) => setRowCountText(e.target.value)}
									className='col-span-3'
									min={MIN_ROWS}
									max={MAX_ROWS}
									aria-invalid={!isRowCountValid}
									aria-describedby='row-count-range'
								/>
								<p
									id='row-count-range'
									className={cn(
										'col-span-3 col-start-2 -mt-2 text-xs',
										isRowCountValid
											? 'text-muted-foreground'
											: 'text-destructive-text'
									)}
								>
									A whole number from {MIN_ROWS} to {MAX_ROWS}
								</p>
							</div>

							<div className='flex items-center justify-between'>
								<label className='flex items-center gap-2 cursor-pointer text-sm'>
									<input
										type='checkbox'
										checked={stopOnError}
										onChange={(e) => setStopOnError(e.target.checked)}
										className='h-4 w-4'
									/>
									Stop on first error
								</label>
								<Button
									variant='outline'
									size='sm'
									onClick={handlePreview}
									disabled={isGenerating}
								>
									<Sparkles className='mr-2 h-4 w-4' />
									Preview Data
								</Button>
							</div>

							{generateError && (
								<p role='alert' className='text-sm text-destructive-text'>
									{generateError}
								</p>
							)}

							{previewData.length > 0 && (
								<div className='border rounded-md max-h-[300px] overflow-auto'>
									<Table>
										<TableHeader>
											<TableRow>
												{columns.slice(0, 5).map((col) => (
													<TableHead
														key={col.name}
														className='whitespace-nowrap'
													>
														{col.name}
													</TableHead>
												))}
											</TableRow>
										</TableHeader>
										<TableBody>
											{previewData.map((row, i) => (
												<TableRow key={i}>
													{columns.slice(0, 5).map((col) => (
														<TableCell
															key={col.name}
															className='font-mono text-xs truncate max-w-[150px]'
														>
															{col.name in row
																? String(row[col.name])
																: 'set by the database'}
														</TableCell>
													))}
												</TableRow>
											))}
										</TableBody>
									</Table>
								</div>
							)}
						</div>

						<DialogFooter>
							<Button variant='outline' onClick={() => onOpenChange(false)}>
								Cancel
							</Button>
							<Button
								onClick={handleGenerate}
								disabled={!isRowCountValid || isGenerating}
							>
								Generate {isRowCountValid && rowCount} Rows
							</Button>
						</DialogFooter>
					</>
				)}

				{progress && (
					<RowImportProgress
						progress={progress}
						isCancelling={isCancelling}
						onCancel={cancel}
						onClose={() => onOpenChange(false)}
					/>
				)}

				{summary && (
					<RowImportSummary action='Seeding' summary={summary}>
						<Button variant='outline' onClick={clearSummary}>
							Back
						</Button>
						<Button onClick={() => onOpenChange(false)}>Done</Button>
					</RowImportSummary>
				)}
			</DialogContent>
		</Dialog>
	)
}
