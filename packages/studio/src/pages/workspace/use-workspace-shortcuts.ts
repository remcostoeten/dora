import { useAdapter, useIsTauri } from '@studio/core/data-provider'
import { getAdapterError } from '@studio/core/data-provider/types'
import { useSettings } from '@studio/core/settings'
import { useEffect, useRef } from 'react'
import {
	matchesAnyShortcut,
	parseShortcuts,
	useEffectiveShortcuts,
	useShortcut
} from '@studio/core/shortcuts'
import {
	clearTableSnapshots,
	closeTab,
	openSettingsView,
	readWorkspace,
	selectActiveTabId,
	setActiveConnection,
	setActiveNav,
	setConnectionDialogOpen,
	toggleCommandPalette,
	toggleDatabasePanel,
	openConnectionDialog,
	selectConnectionList
} from '@studio/core/workspace-store'
import { useAiAssistantStore } from '@studio/features/ai-assistant/store'
import { getRailNavIds, useRailShortcuts } from '@studio/features/app-sidebar'
import { resetZoom, toggleFullscreen, zoomIn, zoomOut } from '@studio/shared/lib/ui-zoom'
import { commands } from '@studio/lib/bindings'
import { toast } from '@studio/shared/ui/notifier'
import { mapConnectionError } from '@studio/shared/utils/error-messages'
import type { ConnectionActions } from './use-connection-actions'

type Args = {
	actions: ConnectionActions
}

function isInsideOpenDialog(event: KeyboardEvent): boolean {
	return (
		event.target instanceof Element &&
		event.target.closest('[role="dialog"][data-state="open"]') !== null
	)
}

export function useWorkspaceShortcuts({ actions }: Args) {
	const shortcuts = useEffectiveShortcuts()
	const isTauri = useIsTauri()
	const { settings } = useSettings()
	const toggleAiAssistant = useAiAssistantStore(function (s) {
		return s.toggleOpen
	})

	const adapter = useAdapter()
	const reconnectingRef = useRef<Set<string>>(new Set())

	async function reconnect(connectionId: string) {
		if (reconnectingRef.current.has(connectionId)) return
		reconnectingRef.current.add(connectionId)
		const name = readWorkspace().connections.byId[connectionId]?.name ?? 'the database'
		try {
			const disconnected = await adapter.disconnectFromDatabase(connectionId)
			if (!disconnected.ok) throw new Error(getAdapterError(disconnected))
			const connected = await adapter.connectToDatabase(connectionId)
			if (!connected.ok) throw new Error(getAdapterError(connected))
			if (!connected.data.connected) {
				throw new Error(connected.data.error ?? 'Could not connect to this database')
			}
			clearTableSnapshots()
			window.dispatchEvent(
				new CustomEvent('dora-schema-refresh', { detail: { connectionId } })
			)
			toast.success(`Reconnected to ${name}`)
		} catch (error) {
			toast.error(`Could not reconnect to ${name}`, {
				description: mapConnectionError(
					error instanceof Error ? error : new Error(String(error))
				)
			})
		} finally {
			reconnectingRef.current.delete(connectionId)
		}
	}

	const inputShortcut = useShortcut({ ignoreInputs: false })
	const $ = useShortcut()

	// Cycle through open connection tabs (Ctrl+Shift+[ / Ctrl+Shift+]).
	function cycleConnection(direction: 1 | -1) {
		const { openConnectionIds, activeConnectionId } = readWorkspace().tabs
		if (openConnectionIds.length < 2) return
		const currentIndex = openConnectionIds.indexOf(activeConnectionId)
		const baseIndex = currentIndex === -1 ? 0 : currentIndex
		const nextIndex =
			(baseIndex + direction + openConnectionIds.length) % openConnectionIds.length
		setActiveConnection(openConnectionIds[nextIndex])
	}

	const paletteCombo = shortcuts.openCommandPalette.combo
	const paletteComboKey = Array.isArray(paletteCombo) ? paletteCombo.join('\n') : paletteCombo

	useEffect(
		function bindCommandPaletteShortcut() {
			const parsed = parseShortcuts(paletteComboKey.split('\n'))
			const root = document.documentElement

			function onKeyDown(event: KeyboardEvent) {
				if (event.defaultPrevented || !matchesAnyShortcut(event, parsed)) return
				event.preventDefault()
				event.stopPropagation()
				toggleCommandPalette()
			}

			// Capture on <html> so it runs before Monaco, which swallows Ctrl+K as a chord prefix.
			root.addEventListener('keydown', onKeyDown, true)
			return () => root.removeEventListener('keydown', onKeyDown, true)
		},
		[paletteComboKey]
	)

	inputShortcut.bind(shortcuts.newConnection.combo).on(
		function () {
			if (readWorkspace().uiChrome.connectionDialog.open) {
				setConnectionDialogOpen(false)
			} else {
				openConnectionDialog(null)
			}
		},
		{ description: shortcuts.newConnection.description }
	)

	$.bind(shortcuts.toggleSidebar.combo).on(toggleDatabasePanel, {
		description: shortcuts.toggleSidebar.description
	})

	$.bind(shortcuts.toggleRightSidebar.combo).on(
		function () {
			if (readWorkspace().uiChrome.activeNavId === 'sql-console' || settings.hideAi) return
			toggleAiAssistant()
		},
		{ description: shortcuts.toggleRightSidebar.description }
	)

	$.bind(shortcuts.reconnect.combo).on(
		function () {
			const activeConnectionId = readWorkspace().tabs.activeConnectionId
			if (activeConnectionId) void reconnect(activeConnectionId)
		},
		{ description: shortcuts.reconnect.description }
	)

	// Go-to chord sequences — except 'typing' so Monaco doesn't intercept
	$.bind(shortcuts.gotoDashboard.combo)
		.except('typing')
		.on(
			function () {
				setActiveNav('database-studio')
			},
			{ description: shortcuts.gotoDashboard.description }
		)

	$.bind(shortcuts.gotoSettings.combo)
		.except('typing')
		.on(
			function () {
				openSettingsView()
			},
			{ description: shortcuts.gotoSettings.description }
		)

	$.bind(shortcuts.openSettings.combo)
		.except('typing')
		.on(
			function () {
				openSettingsView()
			},
			{ description: shortcuts.openSettings.description }
		)

	$.bind(shortcuts.gotoConnections.combo)
		.except('typing')
		.on(
			function () {
				setActiveNav('connections')
			},
			{ description: shortcuts.gotoConnections.description }
		)

	$.bind(shortcuts.gotoEditor.combo)
		.except('typing')
		.on(
			function () {
				setActiveNav('sql-console')
			},
			{ description: shortcuts.gotoEditor.description }
		)

	$.bind(shortcuts.gotoDocker.combo)
		.except('typing')
		.on(
			function () {
				setActiveNav('docker')
			},
			{ description: shortcuts.gotoDocker.description }
		)

	$.bind(shortcuts.gotoPerformance.combo)
		.except('typing')
		.on(
			function () {
				setActiveNav('performance')
			},
			{ description: shortcuts.gotoPerformance.description }
		)

	useRailShortcuts(
		[
			shortcuts.gotoRailItem1.combo,
			shortcuts.gotoRailItem2.combo,
			shortcuts.gotoRailItem3.combo,
			shortcuts.gotoRailItem4.combo,
			shortcuts.gotoRailItem5.combo,
			shortcuts.gotoRailItem6.combo,
			shortcuts.gotoRailItem7.combo,
			shortcuts.gotoRailItem8.combo,
			shortcuts.gotoRailItem9.combo
		],
		function (index) {
			const workspace = readWorkspace()
			const activeType = workspace.connections.byId[workspace.tabs.activeConnectionId]?.type
			const navId = getRailNavIds(activeType === 'posthog')[index]
			if (navId) setActiveNav(navId)
		}
	)

	// Cycle through open connection tab groups (issue #96).
	$.bind(shortcuts.prevConnection.combo)
		.except('typing')
		.on(
			function () {
				cycleConnection(-1)
			},
			{ description: shortcuts.prevConnection.description }
		)
	$.bind(shortcuts.nextConnection.combo)
		.except('typing')
		.on(
			function () {
				cycleConnection(1)
			},
			{ description: shortcuts.nextConnection.description }
		)

	$.bind(shortcuts.zoomIn.combo).on(
		function () {
			zoomIn()
		},
		{ description: shortcuts.zoomIn.description }
	)
	$.bind(shortcuts.zoomOut.combo).on(
		function () {
			zoomOut()
		},
		{ description: shortcuts.zoomOut.description }
	)
	$.bind(shortcuts.zoomReset.combo).on(
		function () {
			resetZoom()
		},
		{ description: shortcuts.zoomReset.description }
	)
	$.bind(shortcuts.toggleFullscreen.combo).on(
		function () {
			toggleFullscreen()
		},
		{ description: shortcuts.toggleFullscreen.description, preventDefault: true }
	)

	$.bind(shortcuts.quitApp.combo).on(
		function () {
			if (isTauri) commands.closeWindow()
		},
		{ description: shortcuts.quitApp.description }
	)

	$.bind(shortcuts.closeTab.combo)
		.except(['typing', isInsideOpenDialog])
		.on(
			function () {
				const workspace = readWorkspace()
				if (workspace.uiChrome.activeNavId !== 'database-studio') return
				const activeTabId = selectActiveTabId(workspace)
				if (activeTabId) {
					closeTab(activeTabId)
					return
				}
				const activeConnectionId = workspace.tabs.activeConnectionId
				if (activeConnectionId) actions.handleCloseConnection(activeConnectionId)
			},
			{ description: shortcuts.closeTab.description }
		)

	// Connection switching by index (1-9)
	for (let index = 0; index < 9; index++) {
		const key = `switchConnection${index + 1}` as keyof typeof shortcuts
		const definition = shortcuts[key]
		if (!definition) continue
		$.bind(definition.combo).on(
			function () {
				const connection = selectConnectionList(readWorkspace())[index]
				if (connection) actions.handleConnectionSelect(connection.id)
			},
			{ description: definition.description }
		)
	}
}
