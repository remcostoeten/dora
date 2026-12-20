import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
	AlertCircle,
	ArrowLeftRight,
	CheckCircle2,
	ChevronDown,
	Database,
	FolderGit2,
	GitCompareArrows,
	RefreshCw
} from 'lucide-react'
import { Spinner } from '@studio/shared/ui/spinner'
import { EmptyState } from '@studio/shared/ui/empty-state'
import { IconStack } from '@studio/shared/ui/empty-state-illustrations'
import { SchemaDiffBodySkeleton } from '@studio/shared/ui/view-loading-shell'
import { useColorScheme } from '@studio/shared/hooks/use-color-scheme'
import { cn } from '@studio/shared/utils/cn'
import { useConnections } from '@studio/core/data-provider'
import type { TableDiff } from '@studio/features/orm-cockpit/diff/types'
import { relativePath } from '@studio/features/orm-cockpit/link/project-labels'
import {
	ConnectionPicker,
	FolderPicker
} from '@studio/features/orm-cockpit/components/compare-pickers'
import { LinkPrompt } from '@studio/features/orm-cockpit/components/link-prompt'
import { SchemaChoice } from '@studio/features/orm-cockpit/components/schema-choice'
import { useOrmCockpit } from '@studio/features/orm-cockpit/components/use-orm-cockpit'
import {
	DriftView,
	type DiffRef,
	type RiskFilter
} from '@studio/features/orm-cockpit/components/drift-view'
import { MigrationPreview } from '@studio/features/orm-cockpit/components/migration-preview'
import { ConverterPanel } from '@studio/features/orm-cockpit/components/converter-panel'
import { buildMigrationPlan } from '@studio/features/orm-cockpit/components/migration-plan'
import '@studio/features/orm-cockpit/orm-cockpit.css'

type CockpitTab = 'drift' | 'converter'

type Props = {
	activeConnectionId: string | undefined
	onOpenInSqlConsole?: (sql: string) => void
	windowControls?: ReactNode
}

function MismatchBanner({
	projectLabel,
	connectionLabel
}: {
	projectLabel: string
	connectionLabel: string
}) {
	return (
		<div className='sd-banner'>
			<span className='sd-dot is-review' />
			<span>
				This project's <code>DATABASE_URL</code> points at <b>{projectLabel}</b>, but you're
				comparing against <b>{connectionLabel}</b>. They look like different databases, so
				the diff below is likely meaningless. Switch the database above, or proceed if you
				know what you're doing.
			</span>
		</div>
	)
}

function toggleInMap(
	map: ReadonlyMap<string, boolean>,
	tables: TableDiff[],
	value: boolean
): Map<string, boolean> {
	const next = new Map(map)
	for (const table of tables) next.set(table.name, value)
	return next
}

export function OrmCockpitPanel({ activeConnectionId, onOpenInSqlConsole, windowControls }: Props) {
	const cockpit = useOrmCockpit(activeConnectionId)
	const { data: connections } = useConnections()
	const colorScheme = useColorScheme()
	const compareConnectionId = cockpit.compareConnectionId
	const connectionName =
		connections?.find((c) => c.id === compareConnectionId)?.name ?? 'this database'
	const [notesOpen, setNotesOpen] = useState(false)
	const [tab, setTab] = useState<CockpitTab>('drift')
	const [includeOverrides, setIncludeOverrides] = useState<Map<string, boolean>>(() => new Map())
	const [openOverrides, setOpenOverrides] = useState<Map<string, boolean>>(() => new Map())
	const [filter, setFilter] = useState<RiskFilter>('all')
	const [hovered, setHovered] = useState<DiffRef | null>(null)
	const [pinned, setPinned] = useState<DiffRef | null>(null)
	const [includeDestructive, setIncludeDestructive] = useState(false)
	const [includeReview, setIncludeReview] = useState(false)

	const busy = cockpit.phase === 'linking' || cockpit.phase === 'analyzing'

	function isOpen(table: TableDiff): boolean {
		return (
			openOverrides.get(table.name) ??
			(table.kind === 'changed' && table.confidence !== 'safe')
		)
	}

	const includedNames = useMemo(
		() =>
			new Set(
				(cockpit.diff?.tables ?? [])
					.filter((table) => includeOverrides.get(table.name) ?? table.kind !== 'removed')
					.map((table) => table.name)
			),
		[cockpit.diff, includeOverrides]
	)

	const plan = useMemo(
		() =>
			buildMigrationPlan(cockpit.migration?.statements ?? [], {
				included: includedNames,
				includeDestructive,
				includeReview,
				wrapped: cockpit.dialect === 'postgres'
			}),
		[cockpit.migration, includedNames, includeDestructive, includeReview, cockpit.dialect]
	)

	const [sqlHovered, setSqlHovered] = useState<DiffRef | null>(null)
	const linkedTables = useMemo(() => new Set(sqlHovered ? [sqlHovered.table] : []), [sqlHovered])

	useEffect(() => {
		setPinned(null)
		setHovered(null)
	}, [cockpit.diff])

	useEffect(() => {
		function onKey(event: KeyboardEvent) {
			if (event.key === 'Escape') setPinned(null)
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [])

	const schemaFile = cockpit.linked?.link.schemaFiles[0]
		? relativePath(cockpit.linked.folder, cockpit.linked.link.schemaFiles[0].path)
		: null

	return (
		<div className='orm-cockpit flex h-full w-full flex-col text-sm' data-scheme={colorScheme}>
			<header className='sd-tb'>
				<div className='sd-tb-l'>
					<div className='sd-title'>
						<GitCompareArrows className='sd-title-ic' />
						Schema Diff
					</div>
					{cockpit.linked || (connections && connections.length > 0) ? (
						<span className='sd-tb-div' />
					) : null}
					<div className='sd-pair'>
						{cockpit.linked ? (
							<>
								<FolderPicker
									folder={cockpit.linked.folder}
									orm={cockpit.linked.orm}
									schemaFile={schemaFile}
									onLink={cockpit.link}
									disabled={busy}
								/>
								<ArrowLeftRight
									className='sd-pair-arrow'
									aria-label='compared with'
								/>
							</>
						) : null}
						<ConnectionPicker
							connections={connections}
							selectedId={compareConnectionId}
							onSelect={cockpit.setCompareConnection}
							disabled={busy}
						/>
					</div>
				</div>
				<div className='sd-tb-r'>
					{cockpit.linked ? (
						<button
							type='button'
							className='sd-btn is-ghost'
							onClick={cockpit.rescan}
							disabled={busy}
						>
							{busy ? <Spinner className='h-3.5 w-3.5' /> : <RefreshCw />}
							Refresh
						</button>
					) : (
						<button
							type='button'
							className='sd-btn is-outline'
							onClick={cockpit.link}
							disabled={busy}
						>
							<FolderGit2 />
							Link project
						</button>
					)}
					{windowControls}
				</div>
			</header>

			{cockpit.connectionMismatch ? (
				<MismatchBanner
					projectLabel={cockpit.connectionMismatch.projectLabel}
					connectionLabel={cockpit.connectionMismatch.connectionLabel}
				/>
			) : null}

			{renderTabBar()}
			<div className='min-h-0 flex-1'>
				{tab === 'converter' ? <ConverterPanel /> : renderBody()}
			</div>
		</div>
	)

	function renderBody() {
		if (!compareConnectionId) {
			return (
				<EmptyState
					loop
					illustration={<IconStack icon={<Database />} />}
					title='No database connection'
					description='Pick a connection above, then link a project to compare your code schema against it.'
				/>
			)
		}

		if (busy && !cockpit.diff) {
			return <SchemaDiffBodySkeleton />
		}

		if (cockpit.phase === 'choice' && cockpit.choices) {
			return (
				<SchemaChoice
					folder={cockpit.choiceFolder}
					choices={cockpit.choices}
					onChoose={(choice) => void cockpit.chooseOrm(choice)}
				/>
			)
		}

		if (cockpit.phase === 'error' && cockpit.error) {
			return (
				<EmptyState
					illustration={<IconStack icon={<AlertCircle />} />}
					title='Could not analyze the project'
					description={cockpit.error}
					actions={[{ id: 'link', label: 'Link a project', onClick: cockpit.link }]}
				/>
			)
		}

		if (!cockpit.linked || !cockpit.diff) {
			return <LinkPrompt connectionName={connectionName} onLink={cockpit.link} />
		}

		return (
			<div className='flex h-full min-h-0 flex-col'>
				{renderNotes()}
				{renderDrift()}
			</div>
		)
	}

	function renderTabBar() {
		const tabs: Array<{
			id: CockpitTab
			label: string
			icon: ReactNode
			count?: string
		}> = [
			{
				id: 'drift',
				label: 'Differences',
				icon: <GitCompareArrows />,
				count: cockpit.diff?.hasChanges ? String(cockpit.diff.tables.length) : undefined
			},
			{ id: 'converter', label: 'Converter', icon: <ArrowLeftRight /> }
		]
		return (
			<div className='sd-tabs' role='tablist' aria-label='Schema Diff'>
				{tabs.map((t) => (
					<button
						key={t.id}
						type='button'
						role='tab'
						aria-selected={tab === t.id}
						className='sd-tab'
						onClick={() => setTab(t.id)}
					>
						{t.icon}
						{t.label}
						{t.count ? <span className='sd-tab-cnt'>{t.count}</span> : null}
					</button>
				))}
				{schemaFile ? <span className='sd-tabs-r sd-mono'>{schemaFile}</span> : null}
			</div>
		)
	}

	function renderDrift() {
		const diff = cockpit.diff
		if (!diff) {
			return null
		}
		if (!diff.hasChanges) {
			return (
				<EmptyState
					illustration={<IconStack icon={<CheckCircle2 />} />}
					title='In sync'
					description={`Your code schema matches ${connectionName}. No changes needed.`}
				/>
			)
		}
		const systemTables =
			cockpit.hiddenCount > 0 || cockpit.showExternal
				? {
						hidden: cockpit.hiddenCount,
						shown: cockpit.showExternal,
						onToggle: () => cockpit.setShowExternal(!cockpit.showExternal)
					}
				: null
		return (
			<div className='sd-diff'>
				<DriftView
					diff={diff}
					plan={plan}
					connectionName={connectionName}
					included={(table) => includedNames.has(table.name)}
					onIncludeChange={(tables, include) =>
						setIncludeOverrides((prev) => toggleInMap(prev, tables, include))
					}
					isOpen={isOpen}
					onOpenChange={(tables, open) =>
						setOpenOverrides((prev) => toggleInMap(prev, tables, open))
					}
					filter={filter}
					onFilterChange={setFilter}
					hovered={hovered}
					pinned={pinned}
					linkedTables={linkedTables}
					linkedRef={sqlHovered}
					onHover={setHovered}
					onPin={(ref) =>
						setPinned((prev) =>
							prev && prev.table === ref.table && prev.target === ref.target
								? null
								: ref
						)
					}
					systemTables={systemTables}
				/>
				<MigrationPreview
					plan={plan}
					orm={cockpit.linked?.orm ?? 'drizzle'}
					sourceLabel={`code → ${connectionName}`}
					hovered={hovered}
					pinned={pinned}
					includeDestructive={includeDestructive}
					includeReview={includeReview}
					onIncludeDestructiveChange={setIncludeDestructive}
					onIncludeReviewChange={setIncludeReview}
					onStatementHover={setSqlHovered}
					onOpenInSqlConsole={onOpenInSqlConsole}
				/>
			</div>
		)
	}

	function renderNotes() {
		if (cockpit.notes.length === 0) return null
		return (
			<div className='sd-notes'>
				<button
					type='button'
					onClick={() => setNotesOpen((v) => !v)}
					className='sd-notes-btn'
					aria-expanded={notesOpen}
				>
					<ChevronDown className={cn('sd-notes-chev', !notesOpen && 'is-closed')} />
					<span className='sd-dot is-review' />
					{cockpit.notes.length} note{cockpit.notes.length === 1 ? '' : 's'} from parse,
					diff and generate
				</button>
				{notesOpen ? (
					<ul className='sd-notes-list'>
						{cockpit.notes.map((note, index) => (
							<li key={index}>
								<span className='sd-notes-src'>{note.source}</span>
								<span className='min-w-0'>{note.message}</span>
							</li>
						))}
					</ul>
				) : null}
			</div>
		)
	}
}
