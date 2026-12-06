import {
	SHORTCUT_CATEGORIES,
	useEffectiveShortcuts,
	useShortcutStore,
	type ShortcutName
} from '@studio/core/shortcuts'
import { ShortcutRecorder } from '@studio/features/sidebar/components/shortcut-recorder'
import { Button } from '@studio/shared/ui/button'
import {
	SettingCard,
	SettingGroup,
	SettingRow,
	isRowVisible,
	useSettingsFilter
} from '../components/setting-primitives'

export function KeybindingsScreen() {
	const { setShortcut, resetShortcut, resetAll, overrides } = useShortcutStore()
	const customized = Object.keys(overrides).length
	const shortcuts = useEffectiveShortcuts()
	const filter = useSettingsFilter()

	const categories = Object.entries(SHORTCUT_CATEGORIES)
		.map(([category, names]) => ({
			category,
			names: names.filter(
				(name) => shortcuts[name] && isRowVisible(filter, `shortcut-${name}`)
			)
		}))
		.filter((group) => group.names.length > 0)

	function renderRow(name: ShortcutName) {
		const definition = shortcuts[name]
		return (
			<SettingRow
				key={name}
				focusId={`shortcut-${name}`}
				label={definition.description}
				help={overrides[name] ? 'Customized' : undefined}
			>
				<ShortcutRecorder
					value={definition.combo}
					onChange={(combo) => setShortcut(name, combo)}
					onReset={() => resetShortcut(name)}
					isDefault={!overrides[name]}
					actionLabel={definition.description}
				/>
			</SettingRow>
		)
	}

	return (
		<>
			<SettingGroup label='Overrides'>
				<SettingCard>
					<SettingRow
						focusId='keybindings-reset-all'
						label='Reset all shortcuts'
						help={
							customized === 0
								? 'Every shortcut uses its default.'
								: `${customized} ${customized === 1 ? 'shortcut is' : 'shortcuts are'} customized. Resetting restores every default.`
						}
					>
						<Button
							variant='outline'
							size='sm'
							disabled={customized === 0}
							onClick={resetAll}
							className='h-7 text-xs'
						>
							Reset all
						</Button>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			{categories.map(({ category, names }) => (
				<SettingGroup key={category} label={category}>
					<SettingCard>{names.map(renderRow)}</SettingCard>
				</SettingGroup>
			))}
		</>
	)
}
