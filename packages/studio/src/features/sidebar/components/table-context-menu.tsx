import { useRef } from 'react'
import { Eye, Scissors, Trash2, Info, Pencil } from 'lucide-react'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger
} from '@studio/shared/ui/dropdown-menu'
import { useMenuKeys } from '@studio/shared/hooks/use-menu-keys'

type TableAction = 'view-table' | 'edit-name' | 'view-info' | 'truncate' | 'delete-table'

type ContextMenuItem = {
	id: TableAction
	label: string
	icon: React.ComponentType<{ className?: string }>
	variant?: 'destructive'
	shortcut?: string
}

const CONTEXT_MENU_ITEMS: ContextMenuItem[] = [
	{ id: 'view-table', label: 'View table', icon: Eye, shortcut: 'V' },
	{ id: 'edit-name', label: 'Edit name', icon: Pencil, shortcut: 'E' },
	{ id: 'view-info', label: 'View info', icon: Info, shortcut: 'I' },
	{ id: 'truncate', label: 'Truncate', icon: Scissors, shortcut: 'T' },
	{ id: 'delete-table', label: 'Drop table', icon: Trash2, variant: 'destructive', shortcut: 'A' }
]

type Props = {
	open: boolean
	onOpenChange: (open: boolean) => void
	onAction: (action: TableAction) => void
	canAlterTables: boolean
	children: React.ReactNode
}

export function TableContextMenu({
	open,
	onOpenChange,
	onAction,
	canAlterTables,
	children
}: Props) {
	const handleMenuKeyDown = useMenuKeys()
	const isRenamingRef = useRef(false)
	const items = canAlterTables
		? CONTEXT_MENU_ITEMS
		: CONTEXT_MENU_ITEMS.filter((item) => item.id === 'view-table' || item.id === 'view-info')
	return (
		<DropdownMenu open={open} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
			<DropdownMenuContent
				align='start'
				className='w-[180px]'
				onKeyDown={handleMenuKeyDown}
				onCloseAutoFocus={(event) => {
					if (isRenamingRef.current) event.preventDefault()
					isRenamingRef.current = false
				}}
			>
				{items.map((item) => (
					<div key={item.id}>
						{item.id === 'truncate' && <DropdownMenuSeparator />}
						<DropdownMenuItem
							data-menu-key={item.shortcut?.toLowerCase()}
							onClick={() => {
								isRenamingRef.current = item.id === 'edit-name'
								// Let the dropdown commit its close before running the
								// action, which may switch views and trigger a heavy
								// re-render. Avoids janking the menu's exit animation.
								requestAnimationFrame(() => onAction(item.id))
							}}
							className={
								item.variant === 'destructive'
									? 'text-destructive-text focus:text-destructive-text focus:bg-red-50 dark:text-red-400 dark:focus:bg-red-900/20'
									: ''
							}
						>
							<item.icon className='h-4 w-4 mr-2' />
							<span>{item.label}</span>
							{item.shortcut && (
								<span className='ml-auto text-xs tracking-widest text-muted-foreground'>
									{item.shortcut}
								</span>
							)}
						</DropdownMenuItem>
					</div>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	)
}

export type { TableAction }
