import { act, render as renderTree, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsProvider } from '@studio/core/settings'
import { CodeEditor } from '@studio/features/drizzle-runner/components/code-editor'
import { SqlEditor } from '@studio/features/sql-console/components/sql-editor'

type MouseListener = (event: unknown) => void

const fake = vi.hoisted(() => {
	const GUTTER = 2
	const mouseListeners = new Set<(event: unknown) => void>()
	const commands = new Map<number, () => void>()

	function createModel(initial: string) {
		let text = initial
		return {
			getValue: () => text,
			setValue: (next: string) => {
				text = next
			},
			getLineCount: () => text.split('\n').length,
			getLineContent: (line: number) => text.split('\n')[line - 1],
			getValueInRange: () => '',
			isDisposed: () => false,
			onDidChangeContent: () => ({ dispose: () => undefined })
		}
	}

	function createEditor() {
		let model: ReturnType<typeof createModel> | null = null
		const overrides: Record<string, unknown> = {
			getModel: () => model,
			setModel: (next: ReturnType<typeof createModel>) => {
				model = next
			},
			onMouseDown: (listener: (event: unknown) => void) => {
				mouseListeners.add(listener)
				return { dispose: () => mouseListeners.delete(listener) }
			},
			addCommand: (keybinding: number, run: () => void) => {
				commands.set(keybinding, run)
			},
			getSelection: () => ({ isEmpty: () => true }),
			getPosition: () => ({ lineNumber: 1, column: 1 }),
			deltaDecorations: () => [],
			getLayoutInfo: () => ({ width: 0, height: 0 })
		}
		return new Proxy(overrides, {
			get: (target, key: string) =>
				key in target ? target[key] : () => ({ dispose: () => undefined })
		})
	}

	const anyApi: unknown = new Proxy(() => undefined, {
		get: (_target, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : anyApi),
		apply: () => ({ dispose: () => undefined })
	})

	return {
		GUTTER,
		mouseListeners,
		commands,
		monaco: {
			languages: anyApi,
			Uri: { parse: (uri: string) => uri },
			Range: class {},
			KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
			KeyCode: { Enter: 3, KeyS: 49, KeyD: 34 },
			MarkerSeverity: {},
			editor: {
				MouseTargetType: { GUTTER_GLYPH_MARGIN: GUTTER },
				getModel: () => null,
				createModel,
				create: createEditor,
				setTheme: () => undefined,
				defineTheme: () => undefined,
				setModelLanguage: () => undefined,
				setModelMarkers: () => undefined,
				getModelMarkers: () => [],
				onDidChangeMarkers: () => ({ dispose: () => undefined }),
				remeasureFonts: () => undefined
			}
		}
	}
})

// The root workspace cannot resolve monaco-editor, so the mock names studio's copy.
vi.mock(
	'../../../../packages/studio/node_modules/monaco-editor/esm/vs/editor/editor.main.js',
	() => fake.monaco
)
vi.mock('@studio/monaco-workers', () => ({ preloadMonacoWorkers: () => undefined }))

const DELETE_SQL = 'DELETE FROM users\nWHERE id = 5;'
const DELETE_DRIZZLE = 'db.delete(users)\n  .where(eq(users.id, 5))'

function render(editor: ReactElement) {
	return renderTree(editor, { wrapper: SettingsProvider })
}

function clickGutter(line: number) {
	const event = { target: { type: fake.GUTTER, position: { lineNumber: line } } }
	act(() => {
		Array.from(fake.mouseListeners).forEach((listener: MouseListener) => listener(event))
	})
}

function sqlEditor(tabId: string, onExecute: (sql?: string) => void) {
	return (
		<SqlEditor
			tabId={tabId}
			value={DELETE_SQL}
			onChange={() => undefined}
			onExecute={onExecute}
			isExecuting={false}
			tables={[]}
			databaseType='postgres'
		/>
	)
}

function drizzleEditor(tabId: string, onExecute: (code?: string) => void) {
	return (
		<CodeEditor
			tabId={tabId}
			value={DELETE_DRIZZLE}
			onChange={() => undefined}
			onExecute={onExecute}
			isExecuting={false}
			tables={[]}
		/>
	)
}

describe.each([
	{ name: 'SQL', editor: sqlEditor, statement: DELETE_SQL },
	{ name: 'Drizzle', editor: drizzleEditor, statement: DELETE_DRIZZLE }
])('run icon in the $name editor', ({ name, editor, statement }) => {
	beforeEach(() => {
		fake.mouseListeners.clear()
		fake.commands.clear()
	})

	it('runs the complete statement once, with the latest handler, after switching tabs', async () => {
		const first = vi.fn()
		const second = vi.fn()
		const latest = vi.fn()
		const view = render(editor(`${name}-1`, first))
		await waitFor(() => expect(fake.mouseListeners.size).toBe(1))

		view.rerender(editor(`${name}-2`, second))
		await act(async () => undefined)
		view.rerender(editor(`${name}-1`, latest))
		await act(async () => undefined)
		await waitFor(() => expect(fake.mouseListeners.size).toBe(1))

		clickGutter(1)

		expect(latest).toHaveBeenCalledTimes(1)
		expect(latest).toHaveBeenCalledWith(statement)
		expect(first).not.toHaveBeenCalled()
		expect(second).not.toHaveBeenCalled()
	})

	it('leaves no listener behind after a remount', async () => {
		const gone = vi.fn()
		const current = vi.fn()
		const view = render(editor(`${name}-3`, gone))
		await waitFor(() => expect(fake.mouseListeners.size).toBe(1))
		view.unmount()
		expect(fake.mouseListeners.size).toBe(0)

		render(editor(`${name}-3`, current))
		await waitFor(() => expect(fake.mouseListeners.size).toBe(1))
		clickGutter(2)

		expect(gone).not.toHaveBeenCalled()
		expect(current).toHaveBeenCalledTimes(1)
	})

	it('runs from Ctrl+Shift+Enter inside the editor', async () => {
		const run = vi.fn()
		render(editor(`${name}-4`, run))
		const { CtrlCmd, Shift } = fake.monaco.KeyMod
		const keybinding = CtrlCmd | Shift | fake.monaco.KeyCode.Enter
		await waitFor(() => expect(fake.commands.has(keybinding)).toBe(true))

		act(() => fake.commands.get(keybinding)?.())

		expect(run).toHaveBeenCalledWith(statement)
	})
})
