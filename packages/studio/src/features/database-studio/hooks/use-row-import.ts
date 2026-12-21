import { useEffect, useRef, useState } from 'react'
import type { ImportCounts, ImportRequest, ImportSummary } from '../utils/row-import'

export type RowImporter = (request: ImportRequest) => Promise<ImportSummary>

/**
 * @name useRowImport
 * @description Runs one import for a dialog and keeps its progress and result. Unmounting the dialog cancels the rows that were not sent yet.
 *
 * @example
 * const { progress, summary, start, cancel } = useRowImport(onImport)
 * await start({ total, readRows, unit: 'Line', stopOnError })
 */
export function useRowImport(onImport: RowImporter) {
	const controllerRef = useRef<AbortController | null>(null)
	const [progress, setProgress] = useState<ImportCounts | null>(null)
	const [isCancelling, setIsCancelling] = useState(false)
	const [summary, setSummary] = useState<ImportSummary | null>(null)

	useEffect(() => () => controllerRef.current?.abort(), [])

	async function start(
		request: Omit<ImportRequest, 'signal' | 'onProgress'>
	): Promise<ImportSummary> {
		const controller = new AbortController()
		controllerRef.current = controller
		setIsCancelling(false)
		setSummary(null)
		setProgress({ saved: 0, failed: 0, unknown: 0, notAttempted: request.total })
		try {
			const result = await onImport({
				...request,
				signal: controller.signal,
				onProgress: setProgress
			})
			setSummary(result)
			return result
		} finally {
			controllerRef.current = null
			setProgress(null)
		}
	}

	function cancel() {
		if (!controllerRef.current) return
		setIsCancelling(true)
		controllerRef.current.abort()
	}

	function clearSummary() {
		setSummary(null)
	}

	return { progress, isCancelling, summary, start, cancel, clearSummary }
}
