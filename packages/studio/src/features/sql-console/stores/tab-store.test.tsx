import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { QueryTabProvider, useQueryTabs } from '@studio/features/sql-console/stores/tab-store'

function storageKey(connectionId: string): string {
	return `dora-query-tabs-${connectionId}`
}

function seed(connectionId: string, sql: string): void {
	localStorage.setItem(
		storageKey(connectionId),
		JSON.stringify({
			tabs: [
				{
					id: `tab-${connectionId}`,
					title: 'Query 1',
					mode: 'sql',
					sqlContent: sql,
					drizzleContent: '',
					result: null,
					isExecuting: false,
					isDirty: false,
					viewMode: 'table',
					chartConfig: null,
					historyEntryId: null,
					connectionId,
					createdAt: 0,
					lastExecutedAt: null
				}
			],
			activeTabId: `tab-${connectionId}`
		})
	)
}

function ActiveQuery() {
	const { activeTab } = useQueryTabs()
	return <span data-testid='query'>{activeTab?.sqlContent ?? ''}</span>
}

function readStoredQuery(connectionId: string): string | undefined {
	const raw = localStorage.getItem(storageKey(connectionId))
	if (!raw) return undefined
	return JSON.parse(raw).tabs[0]?.sqlContent
}

describe('QueryTabProvider connection switching', function () {
	beforeEach(() => {
		localStorage.clear()
	})

	it("does not overwrite the incoming connection's saved tabs", function () {
		seed('a', 'SELECT 1 FROM a')
		seed('b', 'SELECT 2 FROM b')

		const { rerender } = render(
			<QueryTabProvider connectionId='a'>
				<ActiveQuery />
			</QueryTabProvider>
		)

		rerender(
			<QueryTabProvider connectionId='b'>
				<ActiveQuery />
			</QueryTabProvider>
		)

		expect(readStoredQuery('b')).toBe('SELECT 2 FROM b')
		expect(readStoredQuery('a')).toBe('SELECT 1 FROM a')
	})

	it("loads the incoming connection's tabs into state", function () {
		seed('a', 'SELECT 1 FROM a')
		seed('b', 'SELECT 2 FROM b')

		const { rerender, getByTestId } = render(
			<QueryTabProvider connectionId='a'>
				<ActiveQuery />
			</QueryTabProvider>
		)
		expect(getByTestId('query').textContent).toBe('SELECT 1 FROM a')

		rerender(
			<QueryTabProvider connectionId='b'>
				<ActiveQuery />
			</QueryTabProvider>
		)
		expect(getByTestId('query').textContent).toBe('SELECT 2 FROM b')
	})

	it('round-trips A to B and back without losing either side', function () {
		seed('a', 'SELECT 1 FROM a')
		seed('b', 'SELECT 2 FROM b')

		const tree = function (connectionId: string) {
			return (
				<QueryTabProvider connectionId={connectionId}>
					<ActiveQuery />
				</QueryTabProvider>
			)
		}

		const { rerender } = render(tree('a'))
		rerender(tree('b'))
		rerender(tree('a'))

		expect(readStoredQuery('a')).toBe('SELECT 1 FROM a')
		expect(readStoredQuery('b')).toBe('SELECT 2 FROM b')
	})
})

describe('restoring a closed tab', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	function setup() {
		seed('a', 'SELECT 1 FROM a')
		seed('b', 'SELECT 2 FROM b')
		const latest: { current: ReturnType<typeof useQueryTabs> | null } = { current: null }
		function Capture() {
			latest.current = useQueryTabs()
			return null
		}
		function tree(connectionId: string) {
			return (
				<QueryTabProvider connectionId={connectionId}>
					<Capture />
				</QueryTabProvider>
			)
		}
		const { rerender } = render(tree('a'))
		act(() => latest.current!.addTab())
		const closed = latest.current!.tabs[0]
		const { restoreTab } = latest.current!
		act(() => latest.current!.closeTab(closed.id))
		return { latest, closed, restoreTab, switchTo: (id: string) => rerender(tree(id)) }
	}

	it('puts the tab back in its place with its text', () => {
		const { latest, closed, restoreTab } = setup()
		act(() => restoreTab(closed, 0))
		expect(latest.current!.tabs[0].sqlContent).toBe('SELECT 1 FROM a')
		expect(latest.current!.activeTabId).toBe(closed.id)
	})

	it('restores into its own connection after switching away', () => {
		const { latest, closed, restoreTab, switchTo } = setup()
		switchTo('b')
		act(() => restoreTab(closed, 0))
		expect(latest.current!.tabs.map((tab) => tab.sqlContent)).toEqual(['SELECT 2 FROM b'])
		expect(readStoredQuery('a')).toBe('SELECT 1 FROM a')
	})
})

describe('snippets on query tabs', () => {
	let store: ReturnType<typeof useQueryTabs>

	function Capture() {
		store = useQueryTabs()
		return null
	}

	function renderStore() {
		return render(
			<QueryTabProvider connectionId='a'>
				<Capture />
			</QueryTabProvider>
		)
	}

	beforeEach(() => {
		localStorage.clear()
	})

	it('keeps a snippet on its own tab and not on new or duplicated ones', () => {
		renderStore()
		const firstId = store.activeTabId
		act(() => store.setTabSnippet(firstId, 'sql', '7'))

		act(() => store.addTab())
		expect(store.activeTab.snippetIds).toEqual({ sql: null, drizzle: null })

		act(() => store.duplicateTab(firstId))
		expect(store.activeTab.title).toContain('(copy)')
		expect(store.activeTab.snippetIds).toEqual({ sql: null, drizzle: null })
		expect(store.tabs[0].snippetIds.sql).toBe('7')
	})

	it('survives a reload and closing and restoring the tab', () => {
		const view = renderStore()
		act(() => store.setTabSnippet(store.activeTabId, 'sql', '7'))
		view.unmount()

		renderStore()
		const tab = store.activeTab
		expect(tab.snippetIds.sql).toBe('7')

		act(() => store.addTab())
		act(() => store.closeTab(tab.id))
		act(() => store.restoreTab(tab, 0))
		expect(store.activeTab.snippetIds.sql).toBe('7')
	})

	it('remembers one snippet per mode', () => {
		renderStore()
		act(() => store.setTabSnippet(store.activeTabId, 'sql', '7'))
		act(() => store.setTabSnippet(store.activeTabId, 'drizzle', '8'))
		expect(store.activeTab.snippetIds).toEqual({ sql: '7', drizzle: '8' })

		act(() => store.setTabSnippet(store.activeTabId, 'drizzle', null))
		expect(store.activeTab.snippetIds).toEqual({ sql: '7', drizzle: null })
	})

	it('keeps the snippet of tabs saved with a single slot', () => {
		seed('a', 'SELECT 1 FROM a')
		const stored = JSON.parse(localStorage.getItem(storageKey('a'))!)
		stored.tabs[0].snippet = { id: '7', mode: 'drizzle' }
		localStorage.setItem(storageKey('a'), JSON.stringify(stored))

		renderStore()

		expect(store.activeTab.snippetIds).toEqual({ sql: null, drizzle: '7' })
		expect(store.activeTab).not.toHaveProperty('snippet')
	})

	it('lets go of a deleted snippet everywhere', () => {
		renderStore()
		act(() => store.setTabSnippet(store.activeTabId, 'sql', '7'))
		act(() => store.addTab())
		act(() => store.setTabSnippet(store.activeTabId, 'sql', '8'))

		act(() => store.forgetSnippet('7'))

		expect(store.tabs.map((tab) => tab.snippetIds.sql)).toEqual([null, '8'])
	})
})
