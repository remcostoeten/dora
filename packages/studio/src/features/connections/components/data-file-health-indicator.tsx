import { Badge } from '@studio/shared/ui/badge'
import { cn } from '@studio/shared/utils/cn'
import {
	dataFileHealthLabel,
	type DataFileHealth
} from '@studio/features/connections/data-file-health'

type Props = {
	health: DataFileHealth
	className?: string
	compact?: boolean
}

function healthDotClass(health: DataFileHealth): string {
	switch (health) {
		case 'active':
			return 'bg-success-text'
		case 'connected-with-issues':
			return 'bg-warning-text'
		case 'unavailable':
			return 'bg-destructive'
	}
}

function healthBadgeClass(health: DataFileHealth): string {
	switch (health) {
		case 'active':
			return 'border-success-border bg-success-soft text-success-text'
		case 'connected-with-issues':
			return 'border-warning-border bg-warning-soft text-warning-text'
		case 'unavailable':
			return 'border-destructive-border bg-destructive-soft text-destructive-text'
	}
}

export function DataFileHealthIndicator({ health, className, compact = false }: Props) {
	const label = dataFileHealthLabel(health)

	return (
		<Badge
			variant='outline'
			role='status'
			aria-label={`Connection health: ${label}`}
			className={cn(
				'gap-1.5 font-normal',
				healthBadgeClass(health),
				compact && 'rounded-sm px-1.5 py-0 text-2xs leading-4 h-4',
				className
			)}
		>
			<span
				aria-hidden
				className={cn(
					'inline-block h-1.5 w-1.5 rounded-full shrink-0',
					healthDotClass(health)
				)}
			/>
			<span>{label}</span>
		</Badge>
	)
}
