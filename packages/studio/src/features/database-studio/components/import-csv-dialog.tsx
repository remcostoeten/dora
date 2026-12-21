import { useRef, useState, useMemo } from 'react'
import { parseCSV } from '../utils/csv-parser'
import { autoMapColumns, detectTypeMismatch, type ColumnMapping } from '../utils/csv-type-check'
import type { ImportRow } from '../utils/row-import'
import { useRowImport, type RowImporter } from '../hooks/use-row-import'
import { RowImportProgress, RowImportSummary } from './row-import-status'
import type { ColumnDefinition } from '../types'
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogFooter
} from '@studio/shared/ui/dialog'
import { Button } from '@studio/shared/ui/button'
import { AlertTriangle, Upload } from 'lucide-react'

type Props = {
	open: boolean
	onOpenChange: (open: boolean) => void
	tableName: string
	columns: ColumnDefinition[]
	onImport: RowImporter
}

export function ImportCsvDialog({ open, onOpenChange, tableName, columns, onImport }: Props) {
	const fileInputRef = useRef<HTMLInputElement>(null)
	const [csvHeaders, setCsvHeaders] = useState<string[]>([])
	const [csvRows, setCsvRows] = useState<string[][]>([])
	const [lineNumbers, setLineNumbers] = useState<number[]>([])
	const [mapping, setMapping] = useState<ColumnMapping>({})
	const [parseError, setParseError] = useState<string | null>(null)
	const [unevenLines, setUnevenLines] = useState<number[]>([])
	const [hasFile, setHasFile] = useState(false)
	const { progress, isCancelling, summary, start, cancel, clearSummary } = useRowImport(onImport)
	const [skipFirstRow, setSkipFirstRow] = useState(false)
	const [stopOnError, setStopOnError] = useState(false)
	const nonPKColumns = useMemo(() => columns.filter((c) => !c.primaryKey), [columns])

	function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
		const file = e.target.files?.[0]
		if (!file) return

		const MAX_FILE_SIZE_MB = 10
		if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
			setParseError(
				`File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum size is ${MAX_FILE_SIZE_MB} MB.`
			)
			if (fileInputRef.current) fileInputRef.current.value = ''
			return
		}

		const reader = new FileReader()
		reader.onload = (ev) => {
			const text = ev.target?.result as string
			const parsed = parseCSV(text)
			if (parsed.error) {
				setParseError(parsed.error)
				return
			}
			setCsvHeaders(parsed.headers)
			setCsvRows(parsed.rows)
			setLineNumbers(parsed.lineNumbers)
			setUnevenLines(parsed.unevenLines)
			setMapping(autoMapColumns(parsed.headers, nonPKColumns))
			setParseError(null)
			setHasFile(true)
		}
		reader.readAsText(file)
	}

	const firstRow = skipFirstRow ? 1 : 0
	const rowCount = Math.max(0, csvRows.length - firstRow)
	const hasMappedColumn = Object.values(mapping).some(Boolean)

	function readRows(start: number, end: number): ImportRow[] {
		return csvRows.slice(firstRow + start, firstRow + end).map((csvRow, index) => {
			const values: Record<string, unknown> = {}
			csvHeaders.forEach((header, column) => {
				const name = mapping[header]
				if (name) values[name] = csvRow[column] === '' ? null : csvRow[column]
			})
			return { position: lineNumbers[firstRow + start + index], values }
		})
	}

	function handleImport() {
		void start({ total: rowCount, readRows, unit: 'Line', stopOnError })
	}

	function handleClose() {
		if (progress && !isCancelling) {
			cancel()
			return
		}
		setHasFile(false)
		setCsvHeaders([])
		setCsvRows([])
		setLineNumbers([])
		setUnevenLines([])
		setMapping({})
		setParseError(null)
		clearSummary()
		setSkipFirstRow(false)
		setStopOnError(false)
		if (fileInputRef.current) fileInputRef.current.value = ''
		onOpenChange(false)
	}

	return (
		<Dialog open={open} onOpenChange={handleClose}>
			<DialogContent className='max-w-2xl'>
				<DialogHeader>
					<DialogTitle>
						Import CSV into <span className='font-mono'>{tableName}</span>
					</DialogTitle>
				</DialogHeader>

				{!hasFile && (
					<div className='flex flex-col items-center gap-4 py-8'>
						{parseError && (
							<p className='text-sm text-destructive-text flex gap-2 items-center'>
								<AlertTriangle className='h-4 w-4' /> {parseError}
							</p>
						)}
						<Button onClick={() => fileInputRef.current?.click()} className='gap-2'>
							<Upload className='h-4 w-4' /> Select CSV file
						</Button>
						<input
							ref={fileInputRef}
							type='file'
							accept='.csv,.tsv'
							aria-label='Select CSV file'
							className='hidden'
							onChange={handleFileChange}
						/>
					</div>
				)}

				{hasFile && !progress && !summary && (
					<div className='flex flex-col gap-4'>
						{rowCount > 5000 && (
							<p className='text-xs text-warning-text flex gap-1 items-center'>
								<AlertTriangle className='h-3 w-3' />
								Large file ({rowCount} rows). Import may take a moment.
							</p>
						)}

						{unevenLines.length > 0 && (
							<p className='text-xs text-warning-text flex gap-1 items-center'>
								<AlertTriangle className='h-3 w-3 shrink-0' />
								{unevenLines.length === 1
									? `Line ${unevenLines[0]} has`
									: `${unevenLines.length} lines, the first at line ${unevenLines[0]}, have`}{' '}
								a different number of fields than the header. Their values can end up
								in the wrong column.
							</p>
						)}

						{/* Preview */}
						<div className='overflow-x-auto border rounded text-xs'>
							<table className='w-full'>
								<thead className='bg-muted'>
									<tr>
										{csvHeaders.map((h) => (
											<th key={h} className='px-2 py-1 text-left font-mono'>
												{h}
											</th>
										))}
									</tr>
								</thead>
								<tbody>
									{csvRows.slice(firstRow, firstRow + 5).map((row, i) => (
										<tr key={i} className='border-t'>
											{row.map((cell, j) => (
												<td key={j} className='px-2 py-1 font-mono'>
													{cell}
												</td>
											))}
										</tr>
									))}
								</tbody>
							</table>
						</div>

						{/* Mapping */}
						<div className='space-y-2'>
							<p className='text-sm font-medium'>Column mapping</p>
							{csvHeaders.map((header) => {
								const dbCol = mapping[header]
								const colDef = nonPKColumns.find((c) => c.name === dbCol)
								const sampleValue = csvRows[0]?.[csvHeaders.indexOf(header)] ?? ''
								const warning = colDef
									? detectTypeMismatch(sampleValue, colDef.type)
									: null
								return (
									<div key={header} className='flex items-center gap-3'>
										<span className='font-mono text-xs w-32 truncate'>
											{header}
										</span>
										<span className='text-muted-foreground'>→</span>
										<select
											aria-label={`Map CSV column ${header}`}
											value={dbCol ?? ''}
											onChange={(e) =>
												setMapping((prev) => ({
													...prev,
													[header]: e.target.value || null
												}))
											}
											className='flex-1 border rounded px-2 py-1 text-xs bg-background'
										>
											<option value=''>Skip</option>
											{nonPKColumns.map((c) => (
												<option key={c.name} value={c.name}>
													{c.name} ({c.type})
												</option>
											))}
										</select>
										{warning && (
											<span className='text-xs text-warning-text flex gap-1 items-center'>
												<AlertTriangle className='h-3 w-3' />
												{warning}
											</span>
										)}
									</div>
								)
							})}

							{/* Options */}
							<div className='flex flex-col gap-2 pt-2 border-t text-sm'>
								<label className='flex items-center gap-2 cursor-pointer'>
									<input
										type='checkbox'
										checked={skipFirstRow}
										onChange={(e) => setSkipFirstRow(e.target.checked)}
										className='h-4 w-4'
									/>
									Skip the first row below the header
								</label>
								<label className='flex items-center gap-2 cursor-pointer'>
									<input
										type='checkbox'
										checked={stopOnError}
										onChange={(e) => setStopOnError(e.target.checked)}
										className='h-4 w-4'
									/>
									Stop on first error
								</label>
							</div>
						</div>

						<DialogFooter>
							<Button variant='outline' onClick={handleClose}>
								Cancel
							</Button>
							<Button
								onClick={handleImport}
								disabled={rowCount === 0 || !hasMappedColumn}
							>
								Import {rowCount} rows
							</Button>
						</DialogFooter>
					</div>
				)}

				{progress && (
					<RowImportProgress
						progress={progress}
						isCancelling={isCancelling}
						onCancel={cancel}
						onClose={handleClose}
					/>
				)}

				{summary && (
					<RowImportSummary action='Import' summary={summary}>
						<Button onClick={handleClose}>Done</Button>
					</RowImportSummary>
				)}
			</DialogContent>
		</Dialog>
	)
}
