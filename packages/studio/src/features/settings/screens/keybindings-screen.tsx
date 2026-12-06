import { RotateCcw, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
	SHORTCUT_CATEGORIES,
	formatShortcutList,
	useEffectiveShortcuts,
	useShortcutStore,
	type ShortcutName
} from '@studio/core/shortcuts'
import { ShortcutRecorder } from '@studio/features/sidebar/components/shortcut-recorder'
import { Button } from '@studio/shared/ui/button'
import { cn } from '@studio/shared/utils/cn'
import {
	SettingCard,
	SettingGroup,
	SettingRow,
	isRowVisible,
	useSettingsFilter
} from '../components/setting-primitives'

const ALL_TAB = '__all__'
const CUSTOMIZED_TAB = '__customized__'

export function KeybindingsScreen() {
	const { setShortcut, resetShortcut, resetAll, overrides } = useShortcutStore()
	const shortcuts = useEffectiveShortcuts()
	const filter = useSettingsFilter()
	const [localQuery, setLocalQuery] = useState('')
	const [selectedCategory, setSelectedCategory] = useState<string>(ALL_TAB)

	const overrideCount = Object.keys(overrides).length
	const categoryNames = useMemo(() => Object.keys(SHORTCUT_CATEGORIES), [])
	const needle = localQuery.trim().toLowerCase()

	const categories = useMemo(() => {
		return Object.entries(SHORTCUT_CATEGORIES)
			.filter(([category]) => {
				if (selectedCategory === ALL_TAB || selectedCategory === CUSTOMIZED_TAB) return true
				return category === selectedCategory
			})
			.map(([category, names]) => ({
				category,
				names: names.filter((name) => {
					const def = shortcuts[name]
					if (!def) return false
					if (!isRowVisible(filter, `shortcut-${name}`)) return false
					if (selectedCategory === CUSTOMIZED_TAB && !overrides[name]) return false
					if (!needle) return true
					const haystack = [
						def.description,
						name,
						category,
						def.scope ?? '',
						formatShortcutList(def.combo),
						Array.isArray(def.combo) ? def.combo.join(' ') : def.combo
					]
						.join(' ')
						.toLowerCase()
					return haystack.includes(needle)
				})
			}))
			.filter((group) => group.names.length > 0)
	}, [filter, needle, overrides, selectedCategory, shortcuts])

	const totalShown = categories.reduce((sum, group) => sum + group.names.length, 0)

	function renderRow(name: ShortcutName) {
		const definition = shortcuts[name]
		const isCustomized = Boolean(overrides[name])
		const helpParts = [
			definition.scope ? `Scope: ${definition.scope}` : null,
			isCustomized ? 'Customized' : null
		].filter(Boolean)

		return (
			<SettingRow
				key={name}
				focusId={`shortcut-${name}`}
				label={definition.description}
				badge={isCustomized ? 'Custom' : undefined}
				help={helpParts.length > 0 ? helpParts.join(' · ') : undefined}
			>
				<ShortcutRecorder
					value={definition.combo}
					onChange={(combo) => setShortcut(name, combo)}
					onReset={() => resetShortcut(name)}
					isDefault={!isCustomized}
					actionLabel={definition.description}
				/>
			</SettingRow>
		)
	}

	return (
		<>
			<div className='mb-4 space-y-2.5'>
				<div className='flex flex-wrap items-center gap-2'>
					<label className='settings-inline-search min-w-[200px] flex-1'>
						<Search className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
						<input
							type='search'
							value={localQuery}
							onChange={(event) => setLocalQuery(event.target.value)}
							placeholder='Filter shortcuts by action, key, or scope…'
							aria-label='Filter shortcuts'
							autoComplete='off'
							spellCheck={false}
						/>
						{localQuery ? (
							<button
								type='button'
								aria-label='Clear shortcut filter'
								onClick={() => setLocalQuery('')}
								className='settings-icon-button h-5 w-5'
							>
								<X className='h-3 w-3' />
							</button>
						) : null}
					</label>

					<span className='font-mono text-[11px] tabular-nums text-muted-foreground'>
						{totalShown} {totalShown === 1 ? 'binding' : 'bindings'}
					</span>

					<Button
						data-settings-focus='keybindings-reset-all'
						variant='ghost'
						size='sm'
						disabled={overrideCount === 0}
						onClick={resetAll}
						className='h-7 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground'
					>
						<RotateCcw className='h-3 w-3' />
						Reset all{overrideCount > 0 ? ` (${overrideCount})` : ''}
					</Button>
				</div>

				<div
					role='tablist'
					aria-label='Shortcut categories'
					className='flex flex-wrap gap-1'
				>
					<button
						type='button'
						role='tab'
						aria-selected={selectedCategory === ALL_TAB}
						onClick={() => setSelectedCategory(ALL_TAB)}
						className={cn(
							'settings-pill',
							selectedCategory === ALL_TAB && 'settings-pill-active'
						)}
					>
						All
					</button>
					{overrideCount > 0 ? (
						<button
							type='button'
							role='tab'
							aria-selected={selectedCategory === CUSTOMIZED_TAB}
							onClick={() => setSelectedCategory(CUSTOMIZED_TAB)}
							className={cn(
								'settings-pill',
								selectedCategory === CUSTOMIZED_TAB && 'settings-pill-active'
							)}
						>
							Customized ({overrideCount})
						</button>
					) : null}
					{categoryNames.map((category) => (
						<button
							key={category}
							type='button'
							role='tab'
							aria-selected={selectedCategory === category}
							onClick={() => setSelectedCategory(category)}
							className={cn(
								'settings-pill',
								selectedCategory === category && 'settings-pill-active'
							)}
						>
							{category}
						</button>
					))}
				</div>
			</div>

			{categories.length === 0 ? (
				<SettingCard className='px-4 py-8 text-center'>
					<p className='text-xs font-medium text-foreground'>No matching shortcuts</p>
					<p className='mt-1 text-[11.5px] text-muted-foreground'>
						{selectedCategory === CUSTOMIZED_TAB
							? 'You have not customized any shortcuts yet.'
							: 'Try clearing the filter or switching back to All categories.'}
					</p>
				</SettingCard>
			) : (
				categories.map(({ category, names }) => (
					<SettingGroup key={category} label={category}>
						<SettingCard>{names.map(renderRow)}</SettingCard>
					</SettingGroup>
				))
			)}
		</>
	)
}
