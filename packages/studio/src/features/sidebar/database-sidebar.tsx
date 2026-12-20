import { sendToSqlConsole } from '@studio/features/sql-console/console-handoff'
import { formatCount } from '@studio/shared/utils/format-count'
import { Plus, Database as DatabaseIcon } from 'lucide-react'
import { memo, useState, useMemo, useEffect, useCallback } from 'react'
import { useIsFetching } from '@tanstack/react-query'
import { SidebarTableSkeleton } from '@studio/shared/ui/skeleton'
import { useToast } from '@studio/shared/ui/use-toast'
import { toast as appToast } from '@studio/shared/ui/notifier'
import { useAdapter, useSchema } from '@studio/core/data-provider'
import { renameTabTable, useActiveTableId } from '@studio/core/workspace-store'
import { useIsTauri } from '@studio/core/data-provider/context'
import { getAdapterError } from '@studio/core/data-provider/types'
import type { DatabaseSchema } from '@studio/lib/bindings'
import { commands } from '@studio/lib/bindings'
import { getAppearanceSettings, applyAppearanceToDOM } from '@studio/shared/lib/appearance-store'
import { loadFontPair } from '@studio/shared/lib/font-loader'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { isConnectionUnavailableError } from '@studio/shared/utils/error-messages'
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle
} from '@studio/shared/ui/alert-dialog'
import { Button } from '@studio/shared/ui/button'
import { ScrollArea } from '@studio/shared/ui/scroll-area'
import { ConnectionSwitcher } from '../connections/components/connection-switcher'
import { Connection } from '../connections/types'
import { DropTableDialog } from '../database-studio/components/drop-table-dialog'
import { BottomToolbar } from './components/bottom-toolbar'
import { ManageTablesDialog, BulkAction } from './components/manage-tables-dialog'
import { RenameTableDialog } from './components/rename-table-dialog'
import { SchemaSelector } from './components/schema-selector'
import { SidebarBottomPanel } from './components/sidebar-bottom-panel'
import { TableInfoDialog } from './components/table-info-dialog'
import { TableList } from './components/table-list'
import type { TableRightClickAction } from './components/table-list'
import { TableSearch } from './components/table-search'
import { useSidebarWidth, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from './hooks/use-sidebar-width'
import { Schema } from './types'
import {
	listSchemaNames,
	listSidebarTables,
	resolveVisibleSchema,
	tablesInSchema
} from './visible-schema'
import { cn } from '@studio/shared/utils/cn'
import { noop } from '@studio/shared/utils/noop'
import {
	getTableRefId,
	getTableRefParts,
	getTableSqlIdentifier,
	buildRenameTableSql,
	getColumnSqlIdentifier
} from '@studio/shared/utils/table-ref'
import { getSourceCaps } from '../connections/source-caps'
import { toTableDialect } from '../database-studio/utils/pending-edits-sql'
import { pickDefaultQueryTable } from '@studio/shared/utils/default-query-table'
import { useStableHandlers } from '../database-studio/hooks/use-stable-handlers'
import { memoWhileClosed } from '../database-studio/utils/memo-while-closed'
import { prefetchTableSnapshot } from '../database-studio/utils/table-snapshot'
import { EmptyState } from '@studio/shared/ui/empty-state'
import { IconStack, SearchIllustration } from '@studio/shared/ui/empty-state-illustrations'

const EXPORT_PAGE_SIZE = 10_000

const TABLE_WRITE_ACTIONS = new Set<TableRightClickAction>([
	'edit-name',
	'delete-table',
	'duplicate-table',
	'truncate'
])

const ALL_SCHEMAS_ID = ''
const NO_SORTING_TABLES: string[] = []
const NO_CONNECTIONS: Connection[] = []

const QuietConnectionSwitcher = memo(ConnectionSwitcher)
const QuietBottomToolbar = memo(BottomToolbar)
const QuietRenameTableDialog = memoWhileClosed(RenameTableDialog)
const QuietDropTableDialog = memoWhileClosed(DropTableDialog)
const QuietTableInfoDialog = memoWhileClosed(TableInfoDialog)

function useIsSchemaFetching(connectionId: string | undefined): boolean {
	return useIsFetching({ queryKey: ['schema', connectionId] }) > 0
}

type SchemaFetchProps = {
	connectionId?: string
}

function SchemaRefreshingBadge({ connectionId }: SchemaFetchProps) {
	const isFetching = useIsSchemaFetching(connectionId)
	if (!isFetching) return null
	return (
		<div className='absolute right-2 top-2 rounded bg-sidebar-accent/90 px-2 py-0.5 text-[10px] text-muted-foreground'>
			Refreshing...
		</div>
	)
}

type SchemaTableSearchProps = SchemaFetchProps &
	Omit<React.ComponentProps<typeof TableSearch>, 'isRefreshing'>

function SchemaTableSearch({ connectionId, ...props }: SchemaTableSearchProps) {
	const isFetching = useIsSchemaFetching(connectionId)
	return <TableSearch {...props} isRefreshing={isFetching} />
}

type NoSchemaProps = SchemaFetchProps & {
	schemaError: string | null
	onRetry: () => void
	onAddConnection: () => void
}

function NoSchemaState({ connectionId, schemaError, onRetry, onAddConnection }: NoSchemaProps) {
	const isFetching = useIsSchemaFetching(connectionId)
	if (isFetching) return <SidebarTableSkeleton rows={8} />
	if (schemaError) return <SchemaErrorState schemaError={schemaError} onRetry={onRetry} />
	return (
		<EmptyState
			size='xs'
			headingLevel='h3'
			loop
			illustration={<IconStack icon={<DatabaseIcon />} />}
			title='No database connected'
			actions={[
				{
					id: 'add-connection',
					label: 'Add connection',
					icon: <Plus />,
					variant: 'secondary',
					onClick: onAddConnection
				}
			]}
		/>
	)
}

type SchemaErrorProps = {
	schemaError: string
	onRetry: () => void
}

function SchemaErrorState({ schemaError, onRetry }: SchemaErrorProps) {
	return (
		<div className='flex flex-col items-center justify-center h-40 px-4 py-6 gap-3'>
			<div className='flex h-10 w-10 items-center justify-center rounded-full bg-destructive/10'>
				<svg
					className='h-5 w-5 text-destructive-text'
					xmlns='http://www.w3.org/2000/svg'
					fill='none'
					viewBox='0 0 24 24'
					strokeWidth={1.5}
					stroke='currentColor'
				>
					<path
						strokeLinecap='round'
						strokeLinejoin='round'
						d='M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z'
					/>
				</svg>
			</div>
			<div className='text-center space-y-1'>
				<h4 className='text-xs font-medium text-foreground'>Connection failed</h4>
				<p className='text-xs text-muted-foreground max-w-[180px] leading-relaxed'>
					{schemaError}
				</p>
			</div>
			<Button variant='outline' size='sm' className='text-xs h-7 px-3 mt-1' onClick={onRetry}>
				Try again
			</Button>
		</div>
	)
}

type ActiveTablePanelProps = {
	schema: DatabaseSchema
	onActiveTableChange: (tableId: string) => void
}

function ActiveTablePanel({ schema, onActiveTableChange }: ActiveTablePanelProps) {
	const activeTableId = useActiveTableId()
	useEffect(
		function showActiveTable() {
			if (activeTableId) onActiveTableChange(activeTableId)
		},
		[activeTableId, onActiveTableChange]
	)
	const activeTable = useMemo(
		function () {
			if (!activeTableId) return null
			return schema.tables.find(function (table) {
				return getTableRefId(table) === activeTableId
			})
		},
		[schema, activeTableId]
	)
	return activeTable ? <SidebarBottomPanel table={activeTable} /> : null
}

type Props = {
	activeNavId?: string
	onNavSelect?: (id: string) => void
	onTableSelect?: (tableId: string, tableName: string) => void
	selectedTableId?: string
	autoSelectFirstTable?: boolean
	onAutoSelectComplete?: () => void
	connections?: Connection[]
	activeConnectionId?: string
	onConnectionSelect?: (id: string) => void
	onAddConnection?: () => void
	onManageConnections?: () => void
	onViewConnection?: (id: string) => void
	onEditConnection?: (id: string) => void
	onDumpConnection?: (id: string) => void
	onDeleteConnection?: (id: string) => void
	onToggleSidebar?: () => void
	isSidebarOpen?: boolean
}

export function DatabaseSidebar({
	activeNavId,
	autoSelectFirstTable,
	connections,
	activeConnectionId,
	isSidebarOpen,
	onNavSelect,
	onTableSelect,
	onAutoSelectComplete,
	onConnectionSelect,
	onAddConnection,
	onManageConnections,
	onViewConnection,
	onEditConnection,
	onDumpConnection,
	onDeleteConnection,
	onToggleSidebar
}: Props = {}) {
	const handlers = useStableHandlers({
		onNavSelect,
		onTableSelect,
		onAutoSelectComplete,
		onConnectionSelect,
		onAddConnection,
		onManageConnections,
		onViewConnection,
		onEditConnection,
		onDumpConnection,
		onDeleteConnection,
		onToggleSidebar
	})

	return (
		<DatabaseSidebarView
			activeNavId={activeNavId}
			autoSelectFirstTable={autoSelectFirstTable}
			connections={connections}
			activeConnectionId={activeConnectionId}
			isSidebarOpen={isSidebarOpen}
			{...handlers}
		/>
	)
}

type ViewProps = Omit<Props, 'selectedTableId'>

const DatabaseSidebarView = memo(function DatabaseSidebarView({
	onNavSelect,
	onTableSelect,
	autoSelectFirstTable,
	onAutoSelectComplete,
	connections = NO_CONNECTIONS,
	activeConnectionId,
	onConnectionSelect = noop,
	onAddConnection = noop,
	onManageConnections = noop,
	onViewConnection,
	onEditConnection,
	onDumpConnection,
	onDeleteConnection,
	onToggleSidebar,
	isSidebarOpen = true
}: ViewProps) {
	const { toast } = useToast()
	const adapter = useAdapter()
	const isTauri = useIsTauri()
	const { width, isResizing, startResize, resetWidth, nudgeWidth } = useSidebarWidth()
	const [, setInternalNavId] = useState('database-studio')

	function handleNavSelect(id: string) {
		if (onNavSelect) {
			onNavSelect(id)
		} else {
			setInternalNavId(id)
		}
	}

	const [chosenSchemas, setChosenSchemas] = useState<Record<string, string | null>>({})
	const [searchValue, setSearchValue] = useState('')
	const [selectedTableIds, setSelectedTableIds] = useState<string[]>([])
	const [isMultiSelectMode, setIsMultiSelectMode] = useState(false)
	const [editingTableId] = useState<string | undefined>()

	// Shares the ['schema', connectionId] query with DatabaseStudio — a private
	// fetch here meant every connect ran connect + introspection twice.
	const schemaQuery = useSchema(activeConnectionId)
	const schema: DatabaseSchema | null = schemaQuery.data ?? null
	const schemaError = schemaQuery.isError
		? schemaQuery.error instanceof Error
			? schemaQuery.error.message
			: 'Failed to load schema'
		: null

	const [showRenameDialog, setShowRenameDialog] = useState(false)
	const [showDropDialog, setShowDropDialog] = useState(false)
	const [showTruncateDialog, setShowTruncateDialog] = useState(false)
	const [targetTableName, setTargetTableName] = useState<string>('')
	const [isDdlLoading, setIsDdlLoading] = useState(false)
	const [showTableInfoDialog, setShowTableInfoDialog] = useState(false)
	const [tableInfoTarget, setTableInfoTarget] = useState<string>('')
	const [bulkActionConfirm, setBulkActionConfirm] = useState<{
		open: boolean
		action: BulkAction | null
	}>({ open: false, action: null })

	const refreshSchema = useCallback(
		function () {
			window.dispatchEvent(
				new CustomEvent('dora-schema-refresh', {
					detail: { connectionId: activeConnectionId }
				})
			)
		},
		[activeConnectionId]
	)

	useEffect(function initAppearance() {
		const settings = getAppearanceSettings()
		applyAppearanceToDOM(settings)
		if (settings.fontPair !== 'system') {
			loadFontPair(settings.fontPair)
		}
	}, [])

	useEffect(
		function reportSchemaError() {
			if (!schemaQuery.isError) return
			const error = schemaQuery.error
			console.error('Failed to fetch schema:', error)
			// The tree already renders a "Connection failed" panel with a retry, so a
			// toast on top of it is the same failure told twice.
			if (isConnectionUnavailableError(error)) return
			appToast.error('Failed to fetch schema', {
				description: error instanceof Error ? error.message : String(error)
			})
		},
		[schemaQuery.isError, schemaQuery.error]
	)

	const chosenSchema = activeConnectionId ? chosenSchemas[activeConnectionId] : undefined
	const visibleSchema = useMemo(
		() => (schema ? resolveVisibleSchema(schema, chosenSchema) : null),
		[schema, chosenSchema]
	)

	const selectionScope = `${activeConnectionId ?? ''}\n${visibleSchema ?? ''}`
	const [selectedScope, setSelectedScope] = useState(selectionScope)
	if (selectedScope !== selectionScope) {
		setSelectedScope(selectionScope)
		setSelectedTableIds([])
		setBulkActionConfirm({ open: false, action: null })
	}

	const showSchema = useCallback(
		function (name: string | null) {
			if (!activeConnectionId) return
			setChosenSchemas((current) =>
				current[activeConnectionId] === name
					? current
					: { ...current, [activeConnectionId]: name }
			)
		},
		[activeConnectionId]
	)

	const showSchemaOfTable = useCallback(
		function (tableId: string) {
			const { schemaName } = getTableRefParts(tableId)
			if (!activeConnectionId || !schemaName) return
			setChosenSchemas((current) =>
				current[activeConnectionId] === null || current[activeConnectionId] === schemaName
					? current
					: { ...current, [activeConnectionId]: schemaName }
			)
		},
		[activeConnectionId]
	)

	useEffect(
		function handleAutoSelectFirstTable() {
			if (!autoSelectFirstTable || !onTableSelect || !schema) return
			const firstTable = pickDefaultQueryTable(tablesInSchema(schema, visibleSchema))
			if (!firstTable) return
			onTableSelect(getTableRefId(firstTable), firstTable.name)
			if (onAutoSelectComplete) {
				onAutoSelectComplete()
			}
		},
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[schema, autoSelectFirstTable]
	)

	const listedTables = useMemo(
		() => (schema ? listSidebarTables(schema, visibleSchema, searchValue) : []),
		[schema, visibleSchema, searchValue]
	)

	const activeConnection = useMemo(
		function () {
			if (!activeConnectionId) return null
			return (
				connections.find(function (connection) {
					return connection.id === activeConnectionId
				}) || null
			)
		},
		[connections, activeConnectionId]
	)
	const tableDialect = toTableDialect(activeConnection?.type)
	const canAlterTables = activeConnection ? !getSourceCaps(activeConnection).isReadonly : false

	function handleTableSelect(tableId: string) {
		if (onTableSelect) {
			onTableSelect(tableId, getTableRefParts(tableId).tableName)
		}
	}

	const handleTablePrefetch = useCallback(
		function (tableId: string) {
			void prefetchTableSnapshot(adapter, activeConnectionId, tableId)
		},
		[adapter, activeConnectionId]
	)

	function handleTableMultiSelect(tableId: string, checked: boolean) {
		if (checked) {
			setSelectedTableIds(function (prev) {
				return [...prev, tableId]
			})
		} else {
			setSelectedTableIds(function (prev) {
				return prev.filter(function (id) {
					return id !== tableId
				})
			})
		}
	}

	function handleContextAction(tableId: string, action: string) {
		handleRightClickAction(action as TableRightClickAction, tableId)
	}

	function handleRightClickAction(action: TableRightClickAction, tableId: string) {
		if (!canAlterTables && TABLE_WRITE_ACTIONS.has(action)) return
		if (action === 'delete-table') {
			setTargetTableName(tableId)
			setShowDropDialog(true)
		} else if (action === 'edit-name') {
			setTargetTableName(tableId)
			setShowRenameDialog(true)
		} else if (action === 'copy-name') {
			const tableName = getTableRefParts(tableId).tableName
			navigator.clipboard.writeText(tableName).then(
				() =>
					toast({
						title: 'Copied to clipboard',
						description: `Table name "${tableName}" copied.`
					}),
				(error) =>
					appToast.error('Failed to copy table name', {
						description: error instanceof Error ? error.message : String(error)
					})
			)
		} else if (action === 'view-table') {
			handleTableSelect(tableId)
			handleNavSelect('database-studio')
		} else if (action === 'open-in-sql-console') {
			handleNavSelect('sql-console')
			window.setTimeout(
				() => sendToSqlConsole('dora-open-table-in-sql', { tableName: tableId }),
				0
			)
		} else if (action === 'duplicate-table') {
			handleDuplicateTable(tableId)
		} else if (action === 'view-info') {
			setTableInfoTarget(tableId)
			setShowTableInfoDialog(true)
		} else if (action === 'export-schema') {
			handleExportTableSchema(tableId)
		} else if (action === 'export-json') {
			handleExportTableData(tableId, 'json')
		} else if (action === 'export-sql') {
			handleExportTableData(tableId, 'sql_insert')
		} else if (action === 'truncate') {
			setTargetTableName(tableId)
			setShowTruncateDialog(true)
		}
	}

	async function handleRenameTable(currentTableName: string, newName: string) {
		if (!activeConnectionId || !currentTableName || !canAlterTables) return

		setIsDdlLoading(true)
		try {
			const sql = buildRenameTableSql(currentTableName, newName, tableDialect)
			const result = await adapter.executeBatch(activeConnectionId, [sql])
			if (result.ok) {
				setShowRenameDialog(false)
				if (targetTableName === currentTableName) {
					setTargetTableName('')
				}
				// Don't null the schema — that blanks the tree before the refetch
				// returns (flash). The refetch keeps the current tree visible and
				// swaps in the renamed table when it lands.
				refreshSchema()
				renameTabTable(activeConnectionId, currentTableName, newName)
			} else {
				console.error('Failed to rename table:', getAdapterError(result))
				appToast.error('Failed to rename table', {
					description: getAdapterError(result)
				})
			}
		} catch (error) {
			console.error('Failed to rename table:', error)
			appToast.error('Failed to rename table', {
				description: error instanceof Error ? error.message : String(error)
			})
		} finally {
			setIsDdlLoading(false)
		}
	}

	async function handleDropTable() {
		if (!activeConnectionId || !targetTableName || !canAlterTables) return

		setIsDdlLoading(true)
		try {
			const result = await adapter.dropTable(activeConnectionId, targetTableName)
			if (result.ok) {
				setShowDropDialog(false)
				// Keep the tree painted during the refetch; nulling it flashes an
				// empty sidebar before the fresh schema arrives.
				refreshSchema()
				toast({
					title: 'Table dropped',
					description: `"${targetTableName}" has been removed.`,
					variant: 'success'
				})
			} else {
				const errorMessage = getAdapterError(result)
				console.error('Failed to drop table:', errorMessage)
				appToast.error('Failed to drop table', {
					description: errorMessage
				})
			}
		} catch (error) {
			console.error('Failed to drop table:', error)
			appToast.error('Failed to drop table', {
				description: error instanceof Error ? error.message : String(error)
			})
		} finally {
			setIsDdlLoading(false)
		}
	}

	async function handleTruncateTable() {
		if (!activeConnectionId || !targetTableName || !canAlterTables) return

		setIsDdlLoading(true)
		try {
			const result = await adapter.executeBatch(activeConnectionId, [
				`DELETE FROM ${getTableSqlIdentifier(targetTableName, tableDialect)}`
			])
			if (result.ok) {
				setShowTruncateDialog(false)
				refreshSchema()
				toast({
					title: 'Table truncated',
					description: `All rows from "${getTableRefParts(targetTableName).tableName}" have been deleted.`,
					variant: 'success'
				})
			} else {
				throw new Error(getAdapterError(result))
			}
		} catch (error) {
			appToast.error('Failed to truncate table', {
				description: error instanceof Error ? error.message : String(error)
			})
		} finally {
			setIsDdlLoading(false)
		}
	}

	function handleTableRename(tableId: string, newName: string) {
		setTargetTableName(tableId)
		void handleRenameTable(tableId, newName)
	}

	function escapeSqlString(value: string): string {
		return value.replace(/'/g, "''")
	}

	function toSqlLiteral(value: unknown): string {
		if (value === null || value === undefined) return 'NULL'
		if (typeof value === 'number') {
			return Number.isFinite(value) ? String(value) : 'NULL'
		}
		if (typeof value === 'boolean') {
			return value ? 'TRUE' : 'FALSE'
		}
		if (typeof value === 'bigint') {
			return value.toString()
		}
		if (value instanceof Date) {
			return `'${escapeSqlString(value.toISOString())}'`
		}
		if (typeof value === 'object') {
			return `'${escapeSqlString(JSON.stringify(value))}'`
		}

		return `'${escapeSqlString(String(value))}'`
	}

	function buildInsertExport(tableName: string, rows: Record<string, unknown>[]): string {
		if (rows.length === 0) {
			return `-- No rows to export for ${getTableSqlIdentifier(tableName, tableDialect)}`
		}

		const columns = Object.keys(rows[0])
		const columnList = columns
			.map(function (column) {
				return getColumnSqlIdentifier(column, tableDialect)
			})
			.join(', ')

		const valueGroups = rows
			.map(function (row) {
				const values = columns
					.map(function (column) {
						return toSqlLiteral(row[column])
					})
					.join(', ')

				return `(${values})`
			})
			.join(',\n')

		return `INSERT INTO ${getTableSqlIdentifier(tableName, tableDialect)} (${columnList}) VALUES\n${valueGroups};`
	}

	async function handleDuplicateTable(tableName: string) {
		if (!activeConnectionId) return
		const tableRef = getTableRefParts(tableName)
		if (activeConnection?.type !== 'postgres') {
			toast({
				title: 'Duplicate table not available',
				description:
					'Table duplication is currently supported for PostgreSQL connections only.',
				variant: 'destructive'
			})
			return
		}

		setIsDdlLoading(true)
		try {
			// Find a unique name
			let newName = `${tableRef.tableName}_copy`
			let counter = 1
			while (
				schema?.tables.some(function (t) {
					return t.schema === tableRef.schemaName && t.name === newName
				})
			) {
				counter++
				newName = `${tableRef.tableName}_copy${counter}`
			}

			const sqlCreate = `CREATE TABLE ${getTableSqlIdentifier({ name: newName, schema: tableRef.schemaName })} (LIKE ${getTableSqlIdentifier(tableName)} INCLUDING ALL)`
			const sqlData = `INSERT INTO ${getTableSqlIdentifier({ name: newName, schema: tableRef.schemaName })} SELECT * FROM ${getTableSqlIdentifier(tableName)}`

			const result = await adapter.executeBatch(activeConnectionId, [sqlCreate, sqlData])

			if (result.ok) {
				toast({
					title: 'Table duplicated',
					description: `Table "${tableName}" duplicated as "${newName}".`,
					variant: 'success'
				})
				// Keep the current tree visible during the refetch; the duplicated
				// table appears when the fresh schema lands, no empty-tree flash.
				refreshSchema()
			} else {
				throw new Error(getAdapterError(result))
			}
		} catch (error) {
			console.error('Failed to duplicate table:', error)
			appToast.error('Failed to duplicate table', {
				description: error instanceof Error ? error.message : String(error)
			})
		} finally {
			setIsDdlLoading(false)
		}
	}

	function handleBulkAction(action: BulkAction) {
		if (!activeConnectionId || selectedTableIds.length === 0 || !canAlterTables) return

		if (action === 'drop' || action === 'truncate') {
			setBulkActionConfirm({ open: true, action })
		}
	}

	async function executeBulkAction() {
		if (!activeConnectionId || !bulkActionConfirm.action || !canAlterTables) return

		const action = bulkActionConfirm.action
		setBulkActionConfirm({ open: false, action: null })

		if (action === 'drop') {
			setIsDdlLoading(true)
			try {
				const drops = selectedTableIds.map(function (id) {
					return `DROP TABLE IF EXISTS ${getTableSqlIdentifier(id, tableDialect)}`
				})
				const result = await adapter.executeBatch(activeConnectionId, drops)
				if (result.ok) {
					toast({
						title: 'Tables dropped',
						description: `Successfully dropped ${formatCount(selectedTableIds.length, 'table')}.`,
						variant: 'success'
					})
					setSelectedTableIds([])
					setIsMultiSelectMode(false)
					// Don't blank the tree — let the refetch swap the dropped tables out
					// when the fresh schema arrives, instead of flashing an empty list.
					refreshSchema()
				} else {
					throw new Error(getAdapterError(result))
				}
			} catch (e) {
				console.error(e)
				appToast.error('Failed to drop tables', {
					description: e instanceof Error ? e.message : String(e)
				})
			} finally {
				setIsDdlLoading(false)
			}
		} else if (action === 'truncate') {
			setIsDdlLoading(true)
			try {
				const deletes = selectedTableIds.map(function (id) {
					return `DELETE FROM ${getTableSqlIdentifier(id, tableDialect)}`
				})
				const result = await adapter.executeBatch(activeConnectionId, deletes)
				if (result.ok) {
					toast({
						title: 'Tables truncated',
						description: `Successfully truncated ${formatCount(selectedTableIds.length, 'table')}.`,
						variant: 'success'
					})
					setSelectedTableIds([])
					setIsMultiSelectMode(false)
					refreshSchema()
				} else {
					throw new Error(getAdapterError(result))
				}
			} catch (e) {
				toast({
					title: 'Error truncating tables',
					description: String(e),
					variant: 'destructive'
				})
			} finally {
				setIsDdlLoading(false)
			}
		}
	}

	async function handleExportTableSchema(tableName: string) {
		if (!activeConnectionId) return

		try {
			const schemaResult = await adapter.getSchema(activeConnectionId)
			if (!schemaResult.ok) throw new Error(getAdapterError(schemaResult))

			const table = schemaResult.data.tables.find(function (t) {
				return getTableRefId(t) === tableName
			})
			if (!table) throw new Error(`Table ${tableName} not found`)

			const ddl = `CREATE TABLE ${getTableSqlIdentifier(table)} (\n${table.columns
				.map(function (col) {
					let line = `  "${col.name}" ${col.data_type}`
					if (!col.is_nullable) line += ' NOT NULL'
					if (col.default_value) line += ` DEFAULT ${col.default_value}`
					return line
				})
				.join(',\n')}\n);`

			await navigator.clipboard.writeText(ddl)
			toast({
				title: 'Schema copied',
				description: `DDL for table "${tableName}" copied to clipboard.`
			})
		} catch (error) {
			toast({
				title: 'Error exporting schema',
				description: error instanceof Error ? error.message : 'Unknown error',
				variant: 'destructive'
			})
		}
	}

	async function fetchAllRows(tableName: string) {
		const rows: Record<string, unknown>[] = []
		for (let page = 0; ; page++) {
			const result = await adapter.fetchTableData(
				activeConnectionId!,
				tableName,
				page,
				EXPORT_PAGE_SIZE
			)
			if (!result.ok) throw new Error(getAdapterError(result))
			rows.push(...result.data.rows)
			if (result.data.rows.length < EXPORT_PAGE_SIZE) return rows
		}
	}

	async function handleExportTableData(tableName: string, format: 'json' | 'sql_insert') {
		if (!activeConnectionId) return

		try {
			if (!isTauri) {
				const rows = await fetchAllRows(tableName)
				const payload =
					format === 'json'
						? JSON.stringify(rows, null, 2)
						: buildInsertExport(tableName, rows)

				await navigator.clipboard.writeText(payload)
				toast({
					title: 'Data exported',
					description: `Table "${tableName}" exported as ${format.toUpperCase()} to clipboard.`,
					variant: 'success'
				})
				return
			}

			const result = await commands.exportTable(
				activeConnectionId,
				getTableRefParts(tableName).tableName,
				getTableRefParts(tableName).schemaName,
				format,
				null,
				null,
				null
			)
			if (result.status !== 'ok') throw new Error(formatBackendError(result.error))

			await navigator.clipboard.writeText(result.data)
			toast({
				title: 'Data exported',
				description: `Table "${tableName}" exported as ${format.toUpperCase()} to clipboard.`,
				variant: 'success'
			})
		} catch (error) {
			toast({
				title: 'Error exporting data',
				description: error instanceof Error ? error.message : 'Unknown error',
				variant: 'destructive'
			})
		}
	}

	function handleToolbarAction(action: string) {
		if (action === 'settings') {
			handleNavSelect('settings')
		}
	}

	function handleRefreshClick() {
		if (activeConnectionId) {
			refreshSchema()
		}
	}

	function handleRenameConfirm(newName: string) {
		return handleRenameTable(targetTableName, newName)
	}

	const on = useStableHandlers({
		tableSelect: handleTableSelect,
		tableMultiSelect: handleTableMultiSelect,
		contextAction: handleContextAction,
		rightClickAction: handleRightClickAction,
		tableRename: handleTableRename,
		toolbarAction: handleToolbarAction,
		refreshClick: handleRefreshClick,
		renameConfirm: handleRenameConfirm,
		dropTable: handleDropTable
	})

	const tableInfo = useMemo(
		function () {
			return (
				schema?.tables.find(function (table) {
					return getTableRefId(table) === tableInfoTarget
				}) ?? null
			)
		},
		[schema, tableInfoTarget]
	)

	const availableSchemas = useMemo(
		function (): Schema[] {
			const names = schema ? listSchemaNames(schema) : []
			if (names.length < 2) return []
			const databaseId = activeConnectionId || 'unknown'
			return [
				{ id: ALL_SCHEMAS_ID, name: 'All schemas', databaseId },
				...names.map((name) => ({ id: name, name, databaseId }))
			]
		},
		[schema, activeConnectionId]
	)
	const selectedSchema = availableSchemas.find(
		(item) => item.id === (visibleSchema ?? ALL_SCHEMAS_ID)
	)

	return (
		<div
			className='relative flex flex-col h-full shrink-0 bg-sidebar border-r border-sidebar-border select-none'
			style={{ width }}
		>
			<div
				role='separator'
				aria-orientation='vertical'
				aria-label='Resize sidebar'
				aria-valuenow={width}
				aria-valuemin={SIDEBAR_MIN_WIDTH}
				aria-valuemax={SIDEBAR_MAX_WIDTH}
				tabIndex={0}
				className={cn(
					'absolute inset-y-0 right-0 z-20 w-1.5 translate-x-1/2 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none',
					isResizing && 'bg-primary/60'
				)}
				onMouseDown={startResize}
				onDoubleClick={resetWidth}
				onKeyDown={(event) => {
					if (event.key === 'ArrowLeft') {
						event.preventDefault()
						nudgeWidth(event.shiftKey ? -32 : -8)
					} else if (event.key === 'ArrowRight') {
						event.preventDefault()
						nudgeWidth(event.shiftKey ? 32 : 8)
					}
				}}
			/>

			<div className='flex flex-col shrink-0'>
				<div className='p-0'>
					<QuietConnectionSwitcher
						connections={connections}
						activeConnectionId={activeConnectionId}
						onConnectionSelect={onConnectionSelect}
						onAddConnection={onAddConnection}
						onManageConnections={onManageConnections}
						onViewConnection={onViewConnection}
						onEditConnection={onEditConnection}
						onDumpConnection={onDumpConnection}
						onDeleteConnection={onDeleteConnection}
					/>
				</div>
			</div>

			{schema && (
				<div className='flex flex-col gap-2 px-2 py-2 border-t border-sidebar-border shrink-0'>
					{selectedSchema && (
						<SchemaSelector
							schemas={availableSchemas}
							selectedSchema={selectedSchema}
							onSchemaChange={(next) =>
								showSchema(next.id === ALL_SCHEMAS_ID ? null : next.id)
							}
						/>
					)}

					<SchemaTableSearch
						connectionId={activeConnectionId}
						searchValue={searchValue}
						onSearchChange={setSearchValue}
						onRefresh={on.refreshClick}
					/>
				</div>
			)}

			<div className='flex min-h-0 flex-1 flex-col'>
				<ScrollArea
					className='min-h-0 flex-1 [&>[data-radix-scroll-area-viewport]>div]:!block'
					style={{ flex: 1 }}
				>
					{!schema ? (
						<NoSchemaState
							connectionId={activeConnectionId}
							schemaError={schemaError}
							onRetry={refreshSchema}
							onAddConnection={onAddConnection}
						/>
					) : schemaError ? (
						<SchemaErrorState schemaError={schemaError} onRetry={refreshSchema} />
					) : listedTables.length === 0 ? (
						<EmptyState
							size='xs'
							headingLevel='h3'
							loop
							illustration={<SearchIllustration />}
							title={
								visibleSchema && !searchValue.trim()
									? `No tables found in ${visibleSchema}`
									: 'No tables found'
							}
						/>
					) : (
						<div className='relative'>
							<TableList
								tables={listedTables}
								selectedTableIds={selectedTableIds}
								isMultiSelectMode={isMultiSelectMode}
								activeSortingTableIds={NO_SORTING_TABLES}
								editingTableId={editingTableId}
								onTableSelect={on.tableSelect}
								onTablePrefetch={handleTablePrefetch}
								onTableMultiSelect={on.tableMultiSelect}
								onContextAction={on.contextAction}
								onRightClickAction={on.rightClickAction}
								onTableRename={on.tableRename}
								canAlterTables={canAlterTables}
							/>
							<SchemaRefreshingBadge connectionId={activeConnectionId} />
						</div>
					)}
				</ScrollArea>

				{schema ? (
					<ActiveTablePanel schema={schema} onActiveTableChange={showSchemaOfTable} />
				) : null}
			</div>

			{isMultiSelectMode && canAlterTables && selectedTableIds.length > 0 && (
				<ManageTablesDialog
					selectedCount={selectedTableIds.length}
					onAction={handleBulkAction}
					onClose={function () {
						setIsMultiSelectMode(false)
						setSelectedTableIds([])
					}}
				/>
			)}

			<QuietBottomToolbar
				onToggleSidebar={onToggleSidebar}
				isSidebarOpen={isSidebarOpen}
				onAction={on.toolbarAction}
			/>

			<QuietRenameTableDialog
				open={showRenameDialog}
				onOpenChange={setShowRenameDialog}
				currentName={targetTableName}
				onConfirm={on.renameConfirm}
				isLoading={isDdlLoading}
			/>

			<QuietDropTableDialog
				open={showDropDialog}
				onOpenChange={setShowDropDialog}
				tableName={targetTableName}
				onConfirm={on.dropTable}
				isLoading={isDdlLoading}
			/>

			<AlertDialog
				open={showTruncateDialog}
				onOpenChange={(open) => {
					if (!open) setShowTruncateDialog(false)
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Truncate Table</AlertDialogTitle>
						<AlertDialogDescription>
							Are you sure you want to delete all rows from &quot;
							{getTableRefParts(targetTableName).tableName}&quot;? This action cannot
							be undone.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={isDdlLoading}>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={handleTruncateTable}
							className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
							disabled={isDdlLoading}
						>
							Truncate
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{activeConnectionId && (
				<QuietTableInfoDialog
					open={showTableInfoDialog}
					onOpenChange={setShowTableInfoDialog}
					tableName={tableInfoTarget}
					connectionId={activeConnectionId}
					tableInfo={tableInfo}
					connectionType={activeConnection?.type ?? null}
				/>
			)}

			<AlertDialog
				open={bulkActionConfirm.open}
				onOpenChange={(open) => {
					if (!open) setBulkActionConfirm({ open: false, action: null })
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{bulkActionConfirm.action === 'drop'
								? 'Drop Tables'
								: 'Truncate Tables'}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{bulkActionConfirm.action === 'drop'
								? `Are you sure you want to drop ${selectedTableIds.length} table${selectedTableIds.length > 1 ? 's' : ''}? This action cannot be undone.`
								: `Are you sure you want to truncate ${selectedTableIds.length} table${selectedTableIds.length > 1 ? 's' : ''}? All data will be permanently deleted.`}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<ul
						aria-label='Selected tables'
						className='max-h-48 overflow-y-auto rounded-md bg-muted/40 px-3 py-2 font-mono text-xs break-all'
					>
						{selectedTableIds.map((id) => (
							<li key={id}>{id}</li>
						))}
					</ul>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={executeBulkAction}
							className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
						>
							{bulkActionConfirm.action === 'drop' ? 'Drop' : 'Truncate'}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	)
})
