import type { ColumnDefinition } from '../types'

export type ReadOnlyCode =
	| 'readonly-source'
	| 'privacy-masked'
	| 'no-primary-key'
	| 'composite-primary-key'

export type TableEditReadiness =
	| {
			editable: true
			code: null
			reason: null
	  }
	| {
			editable: false
			code: ReadOnlyCode
			reason: string
	  }

export type SaveFeedbackState =
	| { state: 'idle' }
	| { state: 'saving'; count?: number }
	| { state: 'saved'; count?: number }
	| { state: 'failed'; message?: string }

export type StatusBarEditState =
	| { state: 'idle' }
	| { state: 'saving'; count?: number }
	| { state: 'saved'; count?: number }
	| { state: 'failed'; message?: string; stagedCount: number }
	| { state: 'staged'; count: number }

export function getTableEditReadiness(params: {
	columns: ColumnDefinition[]
	canEditRows: boolean
	masked: boolean
	isDataFileSession?: boolean
}): TableEditReadiness {
	const { columns, canEditRows, masked, isDataFileSession = false } = params

	if (!canEditRows) {
		return {
			editable: false,
			code: 'readonly-source',
			reason: isDataFileSession
				? 'Read-only: file sessions cannot be edited inline'
				: 'Read-only: this source does not allow row edits'
		}
	}

	if (masked) {
		return {
			editable: false,
			code: 'privacy-masked',
			reason: 'Read-only: privacy mode locks cell editing'
		}
	}

	if (columns.length > 0) {
		const primaryKeyCount = columns.filter(function (column) {
			return column.primaryKey
		}).length

		if (primaryKeyCount === 0) {
			return {
				editable: false,
				code: 'no-primary-key',
				reason: 'Read-only: table has no primary key'
			}
		}

		if (primaryKeyCount > 1) {
			return {
				editable: false,
				code: 'composite-primary-key',
				reason: 'Read-only: composite primary keys cannot be edited inline'
			}
		}
	}

	return {
		editable: true,
		code: null,
		reason: null
	}
}

export function resolveStatusBarEditState(params: {
	saveFeedback: SaveFeedbackState
	isSaving: boolean
	stagedCount: number
}): StatusBarEditState {
	const { saveFeedback, isSaving, stagedCount } = params

	if (isSaving || saveFeedback.state === 'saving') {
		return {
			state: 'saving',
			count: saveFeedback.state === 'saving' ? saveFeedback.count : undefined
		}
	}

	if (saveFeedback.state === 'failed') {
		return {
			state: 'failed',
			message: saveFeedback.message,
			stagedCount
		}
	}

	if (stagedCount > 0) {
		return {
			state: 'staged',
			count: stagedCount
		}
	}

	if (saveFeedback.state === 'saved') {
		return {
			state: 'saved',
			count: saveFeedback.count
		}
	}

	return { state: 'idle' }
}
