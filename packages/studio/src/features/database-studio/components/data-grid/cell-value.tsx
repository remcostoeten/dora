import { Check, X, ChevronRight, ChevronDown } from 'lucide-react'
import React, { useState } from 'react'
import { MASK_TOKEN } from '@studio/core/privacy/mask'
import { ColumnDefinition } from '../../types'
import { BlobCell } from '../cells/blob-cell'
import { detectBlob } from '../cells/blob-utils'
import { DateCell } from '../cells/date-cell'
import { IpCell } from '../cells/ip-cell'
import { TokenCell } from '../cells/token-cell'

function JsonCell({ value, tabIndex = 0 }: { value: object; tabIndex?: number }) {
	const [expanded, setExpanded] = useState(false)
	const isArray = Array.isArray(value)
	const keys = isArray ? value.length : Object.keys(value).length
	const summary = isArray
		? `[${keys} item${keys !== 1 ? 's' : ''}]`
		: `{${keys} key${keys !== 1 ? 's' : ''}}`

	if (!expanded) {
		return (
			<button
				type='button'
				tabIndex={tabIndex}
				aria-expanded={false}
				aria-label={`Expand JSON ${summary}`}
				data-cell-action='json'
				className='flex items-center gap-1 rounded-sm text-warning-text hover:text-warning/80 font-mono text-xs transition-colors focus-visible:bg-focus'
				onClick={function (e) {
					e.stopPropagation()
					setExpanded(true)
				}}
			>
				<ChevronRight className='w-3 h-3 shrink-0' aria-hidden='true' />
				<span>{summary}</span>
			</button>
		)
	}

	return (
		<div
			className='text-xs font-mono'
			onClick={function (e) {
				e.stopPropagation()
			}}
		>
			<button
				type='button'
				tabIndex={tabIndex}
				aria-expanded={true}
				aria-label={`Collapse JSON ${summary}`}
				data-cell-action='json'
				className='flex items-center gap-1 rounded-sm text-warning-text hover:text-warning/80 transition-colors mb-1 focus-visible:bg-focus'
				onClick={function () {
					setExpanded(false)
				}}
			>
				<ChevronDown className='w-3 h-3 shrink-0' aria-hidden='true' />
				<span>{summary}</span>
			</button>
			<div className='max-h-48 overflow-auto rounded border border-sidebar-border bg-sidebar/60 p-2 space-y-0.5'>
				{isArray
					? (value as unknown[]).map(function (item, i) {
							return (
								<div key={i} className='flex gap-2'>
									<span className='text-muted-foreground shrink-0'>{i}</span>
									<span className='text-foreground break-all'>
										{typeof item === 'object' && item !== null
											? JSON.stringify(item)
											: String(item)}
									</span>
								</div>
							)
						})
					: Object.entries(value as Record<string, unknown>).map(function ([k, v]) {
							return (
								<div key={k} className='flex gap-2'>
									<span className='text-primary/70 shrink-0'>{k}:</span>
									<span className='text-foreground break-all'>
										{typeof v === 'object' && v !== null
											? JSON.stringify(v)
											: String(v ?? 'null')}
									</span>
								</div>
							)
						})}
			</div>
		</div>
	)
}

function tryParseJson(value: string): object | null {
	const trimmed = value.trimStart()
	if (trimmed[0] !== '{' && trimmed[0] !== '[') return null
	try {
		const parsed = JSON.parse(value)
		return typeof parsed === 'object' && parsed !== null ? parsed : null
	} catch {
		return null
	}
}

type ColumnRenderHints = {
	lowerName: string
	isIpAddress: boolean
	isTokenLike: boolean
	isDate: boolean
	isJsonType: boolean
	isNumericType: boolean
}

const NUMERIC_TYPE =
	/^(?:(?:tiny|small|medium|big)?(?:int|serial)|integer|u?int\d+|serial\d+|decimal|numeric|number|real|float|double)(?![a-z])(?!.*\[\])/i

const columnRenderHints = new WeakMap<ColumnDefinition, ColumnRenderHints>()

function isNumericText(value: unknown): boolean {
	return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))
}

function getColumnRenderHints(column: ColumnDefinition): ColumnRenderHints {
	const cached = columnRenderHints.get(column)
	if (cached) return cached

	const lowerName = column.name.toLowerCase()
	const hints: ColumnRenderHints = {
		lowerName,
		isIpAddress: lowerName.includes('ip_address') || lowerName.includes('ip_addr'),
		isTokenLike:
			lowerName.includes('token') ||
			lowerName.includes('hash') ||
			lowerName.includes('key') ||
			lowerName.includes('signature'),
		isDate:
			lowerName.endsWith('_at') ||
			lowerName.endsWith('_date') ||
			lowerName === 'date' ||
			lowerName === 'timestamp' ||
			Boolean(column.type?.includes('timestamp')) ||
			Boolean(column.type?.includes('date')),
		isJsonType: Boolean(column.type?.toLowerCase().includes('json')),
		isNumericType: NUMERIC_TYPE.test(column.type ?? '')
	}
	columnRenderHints.set(column, hints)
	return hints
}

export function formatCellValue(
	value: unknown,
	column: ColumnDefinition,
	masked?: boolean,
	interactiveTabIndex = 0
): React.ReactNode {
	// Privacy mode: hide the cell contents entirely. A fixed token (not derived
	// from the value) so neither the value nor its length leaks, and it can't be
	// revealed by selecting the text.
	if (masked) {
		return (
			<span
				className='select-none tracking-widest text-muted-foreground'
				title='Hidden (privacy mode)'
				aria-label='Hidden value'
			>
				{MASK_TOKEN}
			</span>
		)
	}

	if (value === null || value === undefined) {
		return <span className='text-muted-foreground italic'>NULL</span>
	}

	// Binary/blob cells: the backend renders these as `0x…` hex (small) or a
	// `<type — size>` summary (large). Detect both and render a dedicated cell.
	const blobInfo = detectBlob(value, column)
	if (blobInfo) {
		return <BlobCell info={blobInfo} />
	}

	const hints = getColumnRenderHints(column)

	if (hints.isIpAddress) {
		return <IpCell value={String(value)} />
	}

	if (hints.isTokenLike && typeof value === 'string' && value.length > 20) {
		return <TokenCell value={value} />
	}

	if (hints.isDate) {
		return <DateCell value={value} columnName={hints.lowerName} />
	}

	if (typeof value === 'boolean') {
		return (
			<div className='flex items-center justify-center'>
				{value ? (
					<Check className='w-3.5 h-3.5 text-emerald-500' />
				) : (
					<X className='w-3.5 h-3.5 text-muted-foreground/30' />
				)}
			</div>
		)
	}

	if (typeof value === 'number' || (hints.isNumericType && isNumericText(value))) {
		return <div className='text-right font-mono text-primary w-full'>{String(value)}</div>
	}

	if (typeof value === 'object') {
		return <JsonCell value={value as object} tabIndex={interactiveTabIndex} />
	}

	// JSON stored as string (common in Postgres jsonb / MySQL JSON columns)
	if (typeof value === 'string' && hints.isJsonType) {
		const parsed = tryParseJson(value)
		if (parsed) return <JsonCell value={parsed} tabIndex={interactiveTabIndex} />
	}

	return <span className='text-foreground'>{String(value)}</span>
}
