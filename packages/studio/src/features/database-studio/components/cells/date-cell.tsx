import { format, formatDistanceToNow, isValid, parseISO } from 'date-fns'
import React, { memo } from 'react'
import { useOptionalSettings, type GridDateFormat } from '@studio/core/settings'
import { cn } from '@studio/shared/utils/cn'

type Props = {
	value: unknown
	columnName: string
}

type DateParts = {
	timestamp: number
	fullDate: string
	time: string
	primaryText: string | null
	secondaryText: string
}

const CACHE_LIMIT = 2000
const RELATIVE_BUCKET_MS = 60_000

const datePartsCache = new Map<string, DateParts | null>()
const relativeTimeCache = new Map<string, string>()
let relativeTimeBucket = 0

function remember<Value>(cache: Map<string, Value>, key: string, value: Value): Value {
	cache.delete(key)
	cache.set(key, value)
	if (cache.size > CACHE_LIMIT) {
		const oldest = cache.keys().next().value
		if (oldest !== undefined) cache.delete(oldest)
	}
	return value
}

function computeDateParts(dateStr: string, dateFormat: GridDateFormat): DateParts | null {
	const date = parseISO(dateStr)
	if (!isValid(date)) return null

	const fullDate = format(date, 'yyyy-MM-dd')
	const time = format(date, 'HH:mm:ss')

	return {
		timestamp: date.getTime(),
		fullDate,
		time,
		primaryText:
			dateFormat === 'relative'
				? null
				: dateFormat === 'local'
					? date.toLocaleDateString()
					: fullDate,
		secondaryText:
			dateFormat === 'relative'
				? fullDate
				: dateFormat === 'local'
					? date.toLocaleTimeString([], {
							hour: '2-digit',
							minute: '2-digit',
							second: '2-digit'
						})
					: time
	}
}

function getDateParts(dateStr: string, dateFormat: GridDateFormat): DateParts | null {
	const key = `${dateFormat}\u0000${dateStr}`
	const cached = datePartsCache.get(key)
	if (cached !== undefined) return remember(datePartsCache, key, cached)
	return remember(datePartsCache, key, computeDateParts(dateStr, dateFormat))
}

function getRelativeTime(timestamp: number, now: number): string {
	const bucket = Math.floor(now / RELATIVE_BUCKET_MS)
	if (bucket !== relativeTimeBucket) {
		relativeTimeBucket = bucket
		relativeTimeCache.clear()
	}

	const key = String(timestamp)
	const cached = relativeTimeCache.get(key)
	if (cached !== undefined) return remember(relativeTimeCache, key, cached)
	return remember(relativeTimeCache, key, formatDistanceToNow(timestamp, { addSuffix: true }))
}

export const DateCell = memo(function DateCell({ value, columnName }: Props) {
	const settingsContext = useOptionalSettings()
	const dateFormat = settingsContext?.settings.gridDateFormat ?? 'iso'

	if (!value) return <span className='text-muted-foreground italic'>NULL</span>

	const dateStr = String(value)
	const parts = getDateParts(dateStr, dateFormat)

	if (!parts) {
		return <span className='text-foreground'>{dateStr}</span>
	}

	const now = Date.now()
	const isExpiringColumn = columnName.includes('expires') || columnName.includes('expiration')
	const isPastDate = parts.timestamp < now
	const relativeTime = getRelativeTime(parts.timestamp, now)
	const { fullDate, time, secondaryText } = parts
	const primaryText = parts.primaryText ?? relativeTime

	return (
		<div
			className='group flex items-center gap-2 min-w-0'
			title={`${fullDate} ${time} (${relativeTime})`}
		>
			{isExpiringColumn && (
				<div
					className={cn(
						'w-1.5 h-1.5 rounded-full shrink-0',
						isPastDate ? 'bg-muted-foreground/30' : 'bg-emerald-500'
					)}
				/>
			)}
			<div className='flex items-baseline gap-1.5 truncate font-mono text-xs'>
				<span
					className={cn(
						'text-foreground',
						isExpiringColumn &&
							isPastDate &&
							'text-muted-foreground line-through decoration-muted-foreground/50'
					)}
				>
					{primaryText}
				</span>
				<span className='text-muted-foreground/50 text-[10px] group-hover:text-muted-foreground transition-colors'>
					{secondaryText}
				</span>
			</div>
		</div>
	)
})
