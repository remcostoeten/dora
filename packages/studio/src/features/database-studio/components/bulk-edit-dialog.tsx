import { Spinner } from '@studio/shared/ui/spinner'
import { useEffect, useState } from 'react'
import { Button } from '@studio/shared/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle
} from '@studio/shared/ui/dialog'
import { Input } from '@studio/shared/ui/input'
import { Label } from '@studio/shared/ui/label'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import type { ColumnDefinition } from '../types'
import { normalizeValueForInsert } from '../utils/studio-data'

type Props = {
	open: boolean
	onOpenChange: (open: boolean) => void
	columns: ColumnDefinition[]
	selectedCount: number
	onSubmit: (columnName: string, value: unknown) => void
	isLoading?: boolean
}

export function BulkEditDialog({
	open,
	onOpenChange,
	columns,
	selectedCount,
	onSubmit,
	isLoading = false
}: Props) {
	const [selectedColumn, setSelectedColumn] = useState<string>('')
	const [newValue, setNewValue] = useState<string>('')

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault()
		if (!selectedColumn) return

		const column = columns.find(function (c) {
			return c.name === selectedColumn
		})
		if (!column) return

		onSubmit(selectedColumn, normalizeValueForInsert(column, newValue))
	}

	useEffect(
		function resetOnClose() {
			if (open) return
			setSelectedColumn('')
			setNewValue('')
		},
		[open]
	)

	// Filter out primary key columns - can't bulk edit those
	const editableColumns = columns.filter(function (c) {
		return !c.primaryKey
	})

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className='sm:max-w-[425px]'>
				<DialogHeader>
					<DialogTitle>Bulk Edit</DialogTitle>
					<DialogDescription>
						Set a new value for {selectedCount} selected row
						{selectedCount !== 1 ? 's' : ''}.
					</DialogDescription>
				</DialogHeader>

				<form onSubmit={handleSubmit} className='space-y-4'>
					<div className='space-y-2'>
						<Label htmlFor='column'>Column</Label>
						<Select value={selectedColumn} onValueChange={setSelectedColumn}>
							<SelectTrigger id='column'>
								<SelectValue placeholder='Select a column' />
							</SelectTrigger>
							<SelectContent>
								{editableColumns.map(function (col) {
									return (
										<SelectItem key={col.name} value={col.name}>
											<div className='flex items-center gap-2'>
												<span>{col.name}</span>
												<span className='text-xs text-muted-foreground font-mono'>
													{col.type}
												</span>
											</div>
										</SelectItem>
									)
								})}
							</SelectContent>
						</Select>
					</div>

					<div className='space-y-2'>
						<Label htmlFor='value'>New Value</Label>
						<Input
							id='value'
							value={newValue}
							onChange={function (e) {
								setNewValue(e.target.value)
							}}
							placeholder='Enter new value (leave empty for NULL)'
							disabled={!selectedColumn}
						/>
						{selectedColumn && (
							<p className='text-xs text-muted-foreground'>
								This will update the "{selectedColumn}" column for all{' '}
								{selectedCount} selected rows.
							</p>
						)}
					</div>

					<DialogFooter>
						<Button
							type='button'
							variant='outline'
							onClick={function () {
								onOpenChange(false)
							}}
							disabled={isLoading}
						>
							Cancel
						</Button>
						<Button type='submit' disabled={!selectedColumn || isLoading}>
							{isLoading && <Spinner className='h-4 w-4 mr-2' />}
							Update {selectedCount} Row{selectedCount !== 1 ? 's' : ''}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	)
}
