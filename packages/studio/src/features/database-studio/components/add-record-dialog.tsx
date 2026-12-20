import { Spinner } from '@studio/shared/ui/spinner'
import { useState, useEffect } from 'react'
import { Button } from '@studio/shared/ui/button'
import type { ColumnDefinition } from '../types'
import { hasLineBreak, keepLineBreaks } from './data-grid/use-cell-editing'
import { StudioDialog } from './studio-dialog'

function toFieldText(value: unknown): string {
	if (value === null || value === undefined) return ''
	return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function isTextType(type: string): boolean {
	return /char|text|string/i.test(type)
}

function isValidJson(text: string): boolean {
	try {
		JSON.parse(text)
		return true
	} catch {
		return false
	}
}

type Props = {
	open: boolean
	onOpenChange: (open: boolean) => void
	columns: ColumnDefinition[]
	onSubmit: (rowData: Record<string, unknown>) => void
	isLoading?: boolean
	initialData?: Record<string, unknown>
	mode?: 'add' | 'duplicate' | 'edit'
}

export function AddRecordDialog({
	open,
	onOpenChange,
	columns,
	onSubmit,
	isLoading,
	initialData,
	mode = 'add'
}: Props) {
	const [formData, setFormData] = useState<Record<string, string>>({})

	useEffect(
		function resetFormOnOpen() {
			if (open) {
				const initial: Record<string, string> = {}
				columns.forEach(function initColumn(col) {
					initial[col.name] = toFieldText(initialData?.[col.name])
				})
				setFormData(initial)
			}
		},
		[open, columns, initialData]
	)

	function handleFieldChange(columnName: string, value: string) {
		setFormData(function updateField(prev) {
			return { ...prev, [columnName]: value }
		})
	}

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault()
		const rowData: Record<string, unknown> = {}
		for (const col of columns) {
			const text = getFieldText(col)
			if (mode === 'edit' && !isEdited(col)) continue
			rowData[col.name] = holdsJson(col) && text !== '' ? JSON.parse(text) : text
		}
		onSubmit(rowData)
	}

	function getFieldText(col: ColumnDefinition) {
		return keepLineBreaks(formData[col.name] ?? '', toFieldText(initialData?.[col.name]))
	}

	function isEdited(col: ColumnDefinition) {
		return getFieldText(col) !== toFieldText(initialData?.[col.name])
	}

	function handleTextAreaKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
		if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
		e.preventDefault()
		if (!isLoading) e.currentTarget.form?.requestSubmit()
	}

	function holdsJson(col: ColumnDefinition) {
		const value = initialData?.[col.name]
		return typeof value === 'object' && value !== null
	}

	const editableColumns = columns.filter(function isEditable(col) {
		const isPrimaryAutoIncrement =
			col.primaryKey &&
			(col.type.toLowerCase().includes('serial') ||
				col.type.toLowerCase().includes('autoincrement'))
		return !isPrimaryAutoIncrement
	})

	return (
		<StudioDialog
			open={open}
			onOpenChange={onOpenChange}
			title={
				mode === 'edit'
					? 'Edit Record'
					: mode === 'duplicate'
						? 'Duplicate Record'
						: 'Add New Record'
			}
			description={
				mode === 'edit'
					? 'Update the editable values for this record. Auto-increment primary keys are read-only.'
					: 'Fill in the values for the new record. Primary key fields with auto-increment are excluded.'
			}
			className='max-w-2xl max-h-[calc(var(--app-height)*0.8)] flex flex-col overflow-hidden'
			contentClassName='flex flex-col overflow-hidden p-0'
			footer={
				<>
					<Button
						type='button'
						variant='outline'
						onClick={function handleCancel() {
							onOpenChange(false)
						}}
					>
						Cancel
					</Button>
					<Button type='submit' disabled={isLoading} form='add-record-form'>
						{isLoading ? (
							<>
								<Spinner className='mr-2 h-4 w-4' />
								Saving...
							</>
						) : mode === 'edit' ? (
							'Save Changes'
						) : mode === 'duplicate' ? (
							'Duplicate'
						) : (
							'Add Record'
						)}
					</Button>
				</>
			}
		>
			<form
				id='add-record-form'
				onSubmit={handleSubmit}
				className='flex flex-col flex-1 overflow-hidden h-full'
			>
				<div className='flex-1 overflow-y-auto space-y-4 p-4'>
					{editableColumns.map(function renderField(col) {
						const fieldProps = {
							id: col.name,
							disabled: mode === 'edit' && col.primaryKey,
							value: formData[col.name] || '',
							onChange: function onFieldInput(
								e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
							) {
								const isBroken =
									holdsJson(col) &&
									e.target.value !== '' &&
									!isValidJson(e.target.value)
								e.target.setCustomValidity(isBroken ? 'Enter valid JSON' : '')
								handleFieldChange(col.name, e.target.value)
							},
							placeholder: col.nullable ? 'NULL' : `Enter ${col.type}`,
							required:
								!col.nullable &&
								(mode !== 'edit' || (isEdited(col) && !isTextType(col.type)))
						}

						return (
							<div key={col.name} className='grid grid-cols-3 items-center gap-4'>
								<label
									htmlFor={col.name}
									className='text-sm font-medium text-muted-foreground text-right'
								>
									{col.name}
									{!col.nullable && (
										<span className='text-destructive-text ml-1'>*</span>
									)}
								</label>
								<div className='col-span-2'>
									{hasLineBreak(toFieldText(initialData?.[col.name])) ? (
										<textarea
											{...fieldProps}
											onKeyDown={handleTextAreaKeyDown}
											className='block w-full h-28 resize-none px-3 py-2 rounded-md border border-sidebar-border bg-sidebar text-sm text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus-visible:bg-focus disabled:opacity-60'
										/>
									) : (
										<input
											{...fieldProps}
											type='text'
											className='w-full h-9 px-3 rounded-md border border-sidebar-border bg-sidebar text-sm text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus-visible:bg-focus disabled:opacity-60'
										/>
									)}
									<span className='text-xs text-muted-foreground mt-1'>
										{col.type}
									</span>
								</div>
							</div>
						)
					})}
				</div>
			</form>
		</StudioDialog>
	)
}
