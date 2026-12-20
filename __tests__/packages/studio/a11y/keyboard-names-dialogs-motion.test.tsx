import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModelIdInput } from '@studio/features/ai-assistant/components/model-id-input'
import { formatCellValue } from '@studio/features/database-studio/components/data-grid/cell-value'
import { DraftRow } from '@studio/features/database-studio/components/data-grid/draft-row'
import { FKNavigateIcon } from '@studio/features/database-studio/components/data-grid/fk-icon'
import { FilterBar } from '@studio/features/database-studio/components/filter-bar'
import { ValueEditor } from '@studio/features/kv-studio/value-editor'
import { SidebarBottomPanel } from '@studio/features/sidebar/components/sidebar-bottom-panel'
import {
	REDUCED_MOTION_MEDIA_QUERY,
	useReducedMotionPreference
} from '@studio/shared/hooks/use-reduced-motion'
import { TooltipProvider } from '@studio/shared/ui/tooltip'

describe('Accessibility: keyboard access, names, dialogs, and reduced motion', function () {
	afterEach(function () {
		vi.restoreAllMocks()
	})

	it('renders FKNavigateIcon as a keyboard-focusable button', function () {
		const onNavigate = vi.fn()
		render(
			<FKNavigateIcon
				foreignKey={{
					referencedTable: 'accounts',
					referencedColumn: 'id',
					referencedSchema: 'public'
				}}
				cellValue={7}
				isCellFocused
				onNavigate={onNavigate}
			/>
		)

		const button = screen.getByRole('button', { name: /navigate to accounts/i })
		expect(button.getAttribute('type')).toBe('button')
		expect(button.tabIndex).toBe(0)
		fireEvent.click(button)
		expect(onNavigate).toHaveBeenCalledWith('accounts', 'id', 7, 'public')
	})

	it('renders JsonCell toggle as a keyboard-focusable button with aria-expanded', function () {
		render(
			<div>
				{formatCellValue(
					{ plan: 'pro', seats: 4 },
					{ name: 'meta', type: 'jsonb', nullable: true }
				)}
			</div>
		)

		const expandButton = screen.getByRole('button', { name: /expand json/i })
		expect(expandButton.getAttribute('type')).toBe('button')
		expect(expandButton.tabIndex).toBe(0)
		expect(expandButton.getAttribute('aria-expanded')).toBe('false')

		fireEvent.click(expandButton)

		const collapseButton = screen.getByRole('button', { name: /collapse json/i })
		expect(collapseButton.getAttribute('aria-expanded')).toBe('true')
		expect(screen.getByText('plan:')).toBeInTheDocument()
	})

	it('supports keyboard navigation and selection in ModelIdInput', function () {
		const onChange = vi.fn()
		render(
			<ModelIdInput
				value=''
				onChange={onChange}
				aria-label='Model ID'
				options={[
					{ id: 'gpt-5', label: 'GPT-5', tier: 'standard' },
					{ id: 'claude-sonnet', label: 'Claude Sonnet', tier: 'standard' }
				]}
			/>
		)

		const combobox = screen.getByRole('combobox', { name: 'Model ID' })
		fireEvent.focus(combobox)
		expect(combobox.getAttribute('aria-expanded')).toBe('true')

		fireEvent.keyDown(combobox, { key: 'ArrowDown' })
		fireEvent.keyDown(combobox, { key: 'ArrowDown' })
		fireEvent.keyDown(combobox, { key: 'Enter' })

		expect(onChange).toHaveBeenCalledWith('claude-sonnet')
	})

	it('renders SidebarBottomPanel index popover trigger as a native button', function () {
		render(
			<TooltipProvider>
				<SidebarBottomPanel
					table={{
						name: 'users',
						schema: 'public',
						columns: [
							{
								name: 'id',
								data_type: 'integer',
								is_nullable: false,
								is_primary_key: true,
								default_value: null,
								foreign_key: null
							}
						],
						primary_key_columns: ['id'],
						indexes: [
							{
								name: 'users_pkey',
								column_names: ['id'],
								is_unique: true,
								is_primary: true
							}
						]
					}}
				/>
			</TooltipProvider>
		)

		const trigger = screen.getByRole('button', { name: /indexes/i })
		expect(trigger.tagName).toBe('BUTTON')
		expect(trigger.getAttribute('type')).toBe('button')
	})

	it('gives accessible names to filter column and operator selects', function () {
		render(
			<FilterBar
				isVisible
				columns={[
					{ name: 'id', type: 'integer', nullable: false },
					{ name: 'email', type: 'text', nullable: false }
				]}
				group={{
					logic: 'AND',
					conditions: [{ column: 'email', operator: 'eq', value: 'a@b.com' }]
				}}
				onGroupChange={vi.fn()}
			/>
		)

		expect(screen.getByLabelText('Filter column')).toBeInTheDocument()
		expect(screen.getByLabelText('Filter operator')).toBeInTheDocument()
	})

	it('gives accessible names to draft row inputs', function () {
		render(
			<table>
				<tbody>
					<DraftRow
						variant='top'
						columns={[
							{ name: 'id', type: 'serial', primaryKey: true, nullable: false },
							{ name: 'email', type: 'text', nullable: false }
						]}
						draftRow={{ email: '' }}
						getColumnWidth={() => undefined}
						onDraftChange={vi.fn()}
					/>
				</tbody>
			</table>
		)

		expect(screen.getByLabelText('New row email')).toBeInTheDocument()
	})

	it('gives accessible names to Redis hash field and value inputs', function () {
		render(
			<ValueEditor
				value={{
					type: 'hash',
					entries: [{ field: 'theme', value: 'dark' }],
					truncated: false
				}}
				isSaving={false}
				onSave={vi.fn()}
				onLoadMore={vi.fn()}
			/>
		)

		expect(screen.getByLabelText('Field')).toHaveValue('theme')
		expect(screen.getByLabelText('Value')).toHaveValue('dark')
	})

	it('respects system prefers-reduced-motion media query and reacts to changes', function () {
		let matches = true
		const listeners = new Set<(event: MediaQueryListEvent) => void>()

		vi.spyOn(window, 'matchMedia').mockImplementation(function (query) {
			return {
				matches: query === REDUCED_MOTION_MEDIA_QUERY ? matches : false,
				media: query,
				onchange: null,
				addEventListener: (_event: string, listener: EventListenerOrEventListenerObject) => {
					if (typeof listener === 'function') {
						listeners.add(listener as (event: MediaQueryListEvent) => void)
					}
				},
				removeEventListener: (
					_event: string,
					listener: EventListenerOrEventListenerObject
				) => {
					if (typeof listener === 'function') {
						listeners.delete(listener as (event: MediaQueryListEvent) => void)
					}
				},
				addListener: vi.fn(),
				removeListener: vi.fn(),
				dispatchEvent: vi.fn()
			} as unknown as MediaQueryList
		})

		function Probe() {
			const reduced = useReducedMotionPreference()
			return <span data-testid='reduced-motion'>{String(reduced)}</span>
		}

		render(<Probe />)
		expect(screen.getByTestId('reduced-motion')).toHaveTextContent('true')

		act(function () {
			matches = false
			listeners.forEach(function (listener) {
				listener({ matches: false } as MediaQueryListEvent)
			})
		})

		expect(screen.getByTestId('reduced-motion')).toHaveTextContent('false')
	})
})
