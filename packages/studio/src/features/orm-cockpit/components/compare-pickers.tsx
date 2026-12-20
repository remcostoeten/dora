import { Check, ChevronDown, Database, FolderGit2, FolderPlus } from 'lucide-react'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger
} from '@studio/shared/ui/dropdown-menu'
import type { Connection } from '@studio/features/connections/types'
import type { DetectedOrm } from '@studio/features/orm-cockpit/link/detect-orm'
import { ormLabel, shortFolder } from '@studio/features/orm-cockpit/link/project-labels'

function connectionDetail(connection: Connection): string {
	const where = connection.host ?? connection.database ?? ''
	return where ? `${connection.type} · ${where}` : connection.type
}

export function ConnectionPicker({
	connections,
	selectedId,
	onSelect,
	disabled
}: {
	connections: Connection[] | undefined
	selectedId: string | undefined
	onSelect: (id: string) => void
	disabled?: boolean
}) {
	const selected = connections?.find((c) => c.id === selectedId)
	if (!connections || connections.length === 0) {
		return null
	}
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button type='button' className='sd-chip' disabled={disabled}>
					<Database className='sd-chip-ic' />
					<span className='sd-chip-k'>database</span>
					<span className='sd-chip-v'>{selected?.name ?? 'Select connection'}</span>
					{selected ? <span className='sd-chip-s'>{selected.type}</span> : null}
					<ChevronDown className='sd-chip-chev' />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align='start' className='max-h-[320px] w-72 overflow-y-auto'>
				<DropdownMenuLabel className='sd-eyebrow'>Compare against</DropdownMenuLabel>
				{connections.map((connection) => (
					<DropdownMenuItem
						key={connection.id}
						onClick={() => onSelect(connection.id)}
						className='gap-2.5'
					>
						<Database className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
						<span className='flex min-w-0 flex-1 flex-col'>
							<span className='truncate text-xs font-medium text-foreground'>
								{connection.name}
							</span>
							<span className='truncate font-mono text-[11px] text-muted-foreground'>
								{connectionDetail(connection)}
							</span>
						</span>
						{connection.id === selectedId ? (
							<Check className='h-3.5 w-3.5 shrink-0 text-foreground' />
						) : null}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	)
}

export function FolderPicker({
	folder,
	orm,
	schemaFile,
	onLink,
	disabled
}: {
	folder: string
	orm: DetectedOrm
	schemaFile: string | null
	onLink: () => void
	disabled?: boolean
}) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button type='button' className='sd-chip' disabled={disabled} title={folder}>
					<FolderGit2 className='sd-chip-ic' />
					<span className='sd-chip-k'>code</span>
					<span className='sd-chip-v'>{shortFolder(folder)}</span>
					<span className='sd-chip-s'>{ormLabel(orm)}</span>
					<ChevronDown className='sd-chip-chev' />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align='start' className='w-72'>
				<DropdownMenuLabel className='sd-eyebrow'>Linked folder</DropdownMenuLabel>
				<div className='flex items-center gap-2.5 px-2 py-1.5'>
					<FolderGit2 className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
					<span className='flex min-w-0 flex-1 flex-col'>
						<span className='truncate text-xs font-medium text-foreground'>
							{shortFolder(folder)}
						</span>
						<span className='truncate font-mono text-[11px] text-muted-foreground'>
							{schemaFile ? `${schemaFile} · ` : ''}
							{ormLabel(orm)}
						</span>
					</span>
					<Check className='h-3.5 w-3.5 shrink-0 text-foreground' />
				</div>
				<DropdownMenuSeparator />
				<DropdownMenuItem onClick={onLink} className='gap-2.5 text-xs'>
					<FolderPlus className='h-3.5 w-3.5 text-muted-foreground' />
					Link different folder…
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	)
}
