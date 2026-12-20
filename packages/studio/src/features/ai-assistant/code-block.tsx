import { Check, Copy, FileInput, Maximize2, Minimize2, Play, ShieldCheck } from 'lucide-react'
import { File } from '@pierre/diffs/react'
import { Spinner } from '@studio/shared/ui/spinner'
import { useColorScheme, type ColorScheme } from '@studio/shared/hooks/use-color-scheme'
import { useCallback, useMemo, useState } from 'react'
import { getEnv } from '@studio/core/env'
import { DesktopOnlyButton } from '@studio/core/platform'
import { notifySchemaChanged } from '@studio/core/schema-refresh'
import { commands } from '@studio/lib/bindings'
import { Button } from '@studio/shared/ui/button'
import { cn } from '@studio/shared/utils/cn'
import { buildDryRunSql, getSqlStatementKind, splitSqlStatements } from './sql-code-utils'

const DEFAULT_QUERY_POLL_INTERVAL_MS = 100
const DEFAULT_QUERY_POLL_ATTEMPTS = 50

const QUERY_POLL_INTERVAL_MS =
	Number.parseInt(getEnv('VITE_AI_QUERY_POLL_INTERVAL_MS') ?? '', 10) ||
	DEFAULT_QUERY_POLL_INTERVAL_MS

const QUERY_POLL_ATTEMPTS =
	Number.parseInt(getEnv('VITE_AI_QUERY_POLL_ATTEMPTS') ?? '', 10) || DEFAULT_QUERY_POLL_ATTEMPTS

type Props = {
	language: string | undefined
	code: string
	activeConnectionId: string | null
	onEditorInsert?: (sql: string) => void
	onRunInConsole?: (sql: string) => void
	queryPollIntervalMs?: number
	queryPollAttempts?: number
}

type RunState =
	| { kind: 'idle' }
	| { kind: 'running'; mode: 'run' | 'dry-run' }
	| {
			kind: 'success'
			mode: 'run' | 'dry-run'
			rowCount: number
			durationMs: number
			inConsole?: boolean
	  }
	| { kind: 'error'; mode: 'run' | 'dry-run'; message: string }

const CODE_THEMES = { light: 'pierre-light', dark: 'pierre-dark' } as const

function getFileOptions(scheme: ColorScheme) {
	return {
		disableFileHeader: true,
		overflow: 'scroll',
		theme: CODE_THEMES,
		themeType: scheme
	} as const
}

function formatError(error: unknown): string {
	if (typeof error === 'string') return error
	if (error && typeof error === 'object' && 'detail' in error) {
		return String((error as { detail?: unknown }).detail ?? 'Query failed')
	}
	return 'Query failed'
}

function delay(ms: number): Promise<void> {
	return new Promise(function (resolve) {
		setTimeout(resolve, ms)
	})
}

function getFirstPageRowCount(firstPage: unknown): number {
	if (!Array.isArray(firstPage)) return 0
	return firstPage.length
}

export function CodeBlock({
	language,
	code,
	activeConnectionId,
	onEditorInsert,
	onRunInConsole,
	queryPollIntervalMs,
	queryPollAttempts
}: Props) {
	const [copied, setCopied] = useState(false)
	const [runState, setRunState] = useState<RunState>({ kind: 'idle' })
	const [expanded, setExpanded] = useState(false)

	const isSql = !language || language.toLowerCase() === 'sql'
	const sqlKind = useMemo(
		function () {
			return isSql ? getSqlStatementKind(code) : undefined
		},
		[code, isSql]
	)
	const statementCount = useMemo(
		function () {
			return isSql ? splitSqlStatements(code).length : 0
		},
		[code, isSql]
	)
	const lineCount = code.split('\n').length
	const shouldClamp = lineCount > 12 && !expanded
	const file = useMemo(
		function () {
			return { name: isSql ? 'query.sql' : 'snippet.txt', contents: code }
		},
		[code, isSql]
	)
	const colorScheme = useColorScheme()
	const fileOptions = useMemo(
		function () {
			return getFileOptions(colorScheme)
		},
		[colorScheme]
	)

	const handleCopy = useCallback(
		async function handleCopy() {
			try {
				await navigator.clipboard.writeText(code)
				setCopied(true)
				setTimeout(function () {
					setCopied(false)
				}, 1200)
			} catch {
				/* clipboard refused; swallow */
			}
		},
		[code]
	)

	const runSql = useCallback(
		async function runSql(sql: string, mode: 'run' | 'dry-run') {
			if (!activeConnectionId || runState.kind === 'running') return
			setRunState({ kind: 'running', mode })
			const started = performance.now()
			const pollInterval = queryPollIntervalMs ?? QUERY_POLL_INTERVAL_MS
			const pollAttempts = queryPollAttempts ?? QUERY_POLL_ATTEMPTS
			try {
				const start = await commands.startQuery(activeConnectionId, sql)
				if (start.status === 'error') {
					setRunState({
						kind: 'error',
						mode,
						message: formatError(start.error)
					})
					return
				}
				const queryIds = start.data
				const lastId = queryIds[queryIds.length - 1]
				if (lastId === undefined) {
					setRunState({ kind: 'error', mode, message: 'No query was started.' })
					return
				}
				let info
				let lastStatus: string | undefined
				for (let attempt = 0; attempt < pollAttempts; attempt += 1) {
					const fetched = await commands.fetchQuery(lastId)
					if (fetched.status === 'error') {
						setRunState({
							kind: 'error',
							mode,
							message: formatError(fetched.error)
						})
						return
					}

					info = fetched.data
					lastStatus = info.status
					if (info.status === 'Completed' || info.status === 'Error') {
						break
					}

					await delay(pollInterval)
				}

				const elapsed = Math.round(performance.now() - started)
				if (!info) {
					setRunState({ kind: 'error', mode, message: 'Query timed out.' })
					return
				}
				if (info.error) {
					setRunState({ kind: 'error', mode, message: info.error })
					return
				}
				if (info.status !== 'Completed') {
					const totalMs = pollInterval * pollAttempts
					setRunState({
						kind: 'error',
						mode,
						message: `Query polling reached the client timeout limit (~${totalMs}ms). Last known status: ${lastStatus ?? 'unknown'}. The query may still be executing.`
					})
					return
				}
				const firstPageRowCount = getFirstPageRowCount(info.first_page)
				const rowCount = info.returns_values
					? Math.max(info.affected_rows ?? 0, firstPageRowCount)
					: (info.affected_rows ?? 0)
				if (mode === 'run' && activeConnectionId) {
					notifySchemaChanged(activeConnectionId, sql)
				}
				setRunState({ kind: 'success', mode, rowCount, durationMs: elapsed })
			} catch (e) {
				setRunState({
					kind: 'error',
					mode,
					message: e instanceof Error ? e.message : String(e)
				})
			}
		},
		[activeConnectionId, queryPollIntervalMs, queryPollAttempts, runState.kind]
	)

	const handleRun = useCallback(
		async function handleRun() {
			if (onRunInConsole) {
				if (!activeConnectionId || runState.kind === 'running') return
				setRunState({ kind: 'running', mode: 'run' })
				try {
					onRunInConsole(code)
					setRunState({
						kind: 'success',
						mode: 'run',
						rowCount: 0,
						durationMs: 0,
						inConsole: true
					})
				} catch (e) {
					setRunState({
						kind: 'error',
						mode: 'run',
						message: e instanceof Error ? e.message : String(e)
					})
				}
				return
			}

			await runSql(code, 'run')
		},
		[activeConnectionId, code, onRunInConsole, runSql, runState.kind]
	)

	const handleDryRun = useCallback(
		async function handleDryRun() {
			const dryRunSql = buildDryRunSql(code)
			if (!dryRunSql) return
			await runSql(dryRunSql, 'dry-run')
		},
		[code, runSql]
	)

	return (
		<div className='my-2 overflow-hidden rounded-md border border-sidebar-border bg-muted/40'>
			<div className='flex items-center justify-between gap-2 border-b border-sidebar-border px-2 py-1 text-[10px] uppercase tracking-wider text-muted-foreground'>
				<div className='flex min-w-0 items-center gap-2'>
					<span className='font-semibold text-foreground/80'>{language ?? 'code'}</span>
					{isSql && (
						<span className='truncate normal-case tracking-normal text-muted-foreground'>
							{sqlKind} · {statementCount} stmt{statementCount === 1 ? '' : 's'} ·{' '}
							{lineCount} line{lineCount === 1 ? '' : 's'}
						</span>
					)}
				</div>
				<div className='flex shrink-0 items-center gap-1'>
					{isSql && (
						<Button
							variant='ghost'
							size='sm'
							className='h-6 px-2 text-[10px]'
							onClick={handleRun}
							disabled={!activeConnectionId || runState.kind === 'running'}
							title='Run SQL'
						>
							{runState.kind === 'running' && runState.mode === 'run' ? (
								<Spinner className='mr-1 h-3 w-3' />
							) : (
								<Play className='mr-1 h-3 w-3' />
							)}
							Run
						</Button>
					)}
					{isSql && (
						<DesktopOnlyButton
							variant='ghost'
							size='sm'
							className='h-6 px-2 text-[10px]'
							onClick={handleDryRun}
							disabled={!activeConnectionId || runState.kind === 'running'}
							title='Dry run with EXPLAIN'
						>
							{runState.kind === 'running' && runState.mode === 'dry-run' ? (
								<Spinner className='mr-1 h-3 w-3' />
							) : (
								<ShieldCheck className='mr-1 h-3 w-3' />
							)}
							Dry
						</DesktopOnlyButton>
					)}
					{isSql && onEditorInsert && (
						<Button
							variant='ghost'
							size='sm'
							className='h-6 px-2 text-[10px]'
							onClick={function () {
								onEditorInsert(code)
							}}
							title='Insert into editor'
						>
							<FileInput className='mr-1 h-3 w-3' />
							Editor
						</Button>
					)}
					{lineCount > 12 && (
						<Button
							variant='ghost'
							size='sm'
							className='h-6 px-2 text-[10px]'
							onClick={function () {
								setExpanded(function (value) {
									return !value
								})
							}}
							title={expanded ? 'Collapse SQL' : 'Expand SQL'}
						>
							{expanded ? (
								<Minimize2 className='mr-1 h-3 w-3' />
							) : (
								<Maximize2 className='mr-1 h-3 w-3' />
							)}
							{expanded ? 'Less' : 'More'}
						</Button>
					)}
					<Button
						variant='ghost'
						size='sm'
						className='h-6 px-2 text-[10px]'
						onClick={handleCopy}
						title='Copy code'
					>
						{copied ? (
							<Check className='mr-1 h-3 w-3' />
						) : (
							<Copy className='mr-1 h-3 w-3' />
						)}
						{copied ? 'Copied' : 'Copy'}
					</Button>
				</div>
			</div>
			<div className={cn('min-h-0 overflow-auto', shouldClamp && 'max-h-64')}>
				<File file={file} options={fileOptions} className='text-xs leading-relaxed' />
			</div>
			{runState.kind !== 'idle' && (
				<div
					className={cn(
						'border-t border-sidebar-border px-3 py-1.5 text-[11px]',
						runState.kind === 'error'
							? 'bg-red-500/10 text-red-400'
							: runState.kind === 'success'
								? 'bg-emerald-500/10 text-emerald-400'
								: 'text-muted-foreground'
					)}
				>
					{runState.kind === 'running' &&
						(runState.mode === 'dry-run' ? 'Dry running with EXPLAIN…' : 'Running…')}
					{runState.kind === 'success' &&
						(runState.mode === 'dry-run'
							? `Dry run passed · ${runState.durationMs}ms`
							: runState.inConsole
								? 'Opened in query runner'
								: `${runState.rowCount} row${runState.rowCount === 1 ? '' : 's'} · ${runState.durationMs}ms`)}
					{runState.kind === 'error' && runState.message}
				</div>
			)}
		</div>
	)
}
