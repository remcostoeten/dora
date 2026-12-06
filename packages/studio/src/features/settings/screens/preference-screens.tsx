import { useSettings, type SettingsState } from '@studio/core/settings'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import { Switch } from '@studio/shared/ui/switch'
import {
	SegmentedControl,
	SettingCard,
	SettingGroup,
	SettingRow
} from '../components/setting-primitives'
import { useAnalyticsSharing } from '../use-analytics-sharing'

export function GeneralScreen() {
	const { settings, updateSetting } = useSettings()
	return (
		<>
			<SettingGroup label='Notifications'>
				<SettingCard>
					<SettingRow
						focusId='general-show-toasts'
						label='Show toasts'
						labelId='general-toasts-label'
						help='Short messages in the corner after saves, copies, exports and errors.'
					>
						<Switch
							aria-labelledby='general-toasts-label'
							checked={settings.showToasts !== false}
							onCheckedChange={(checked) => updateSetting('showToasts', checked)}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Assistant'>
				<SettingCard>
					<SettingRow
						focusId='general-hide-ai'
						label='Hide AI'
						labelId='general-hide-ai-label'
						help='Removes every AI entry point: the assistant panel and its corner button, Cmd+K generation in the SQL console, AI explain and fix actions, and the AI sections in these settings.'
					>
						<Switch
							aria-labelledby='general-hide-ai-label'
							checked={settings.hideAi}
							onCheckedChange={(checked) => updateSetting('hideAi', checked)}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>
		</>
	)
}

export function DataGridScreen() {
	const { settings, updateSetting } = useSettings()
	return (
		<SettingGroup label='Selection'>
			<SettingCard>
				<SettingRow
					focusId='data-grid-selection-bar'
					label='Selection bar'
					labelId='data-grid-selection-label'
					help='Style of the bar with row actions that appears when you select rows.'
				>
					<SegmentedControl
						label='Selection bar'
						value={settings.selectionBarStyle || 'static'}
						options={[
							{ value: 'floating', label: 'Floating pill' },
							{ value: 'static', label: 'Static bar' }
						]}
						onChange={(value) => updateSetting('selectionBarStyle', value)}
					/>
				</SettingRow>
			</SettingCard>
		</SettingGroup>
	)
}

export function ConnectionsScreen() {
	const { settings, updateSetting, updateSettings } = useSettings()
	return (
		<>
			<SettingGroup label='Startup'>
				<SettingCard>
					<SettingRow
						focusId='connections-startup'
						label='On launch'
						htmlFor='connections-startup-select'
						help='Reconnect to the database you used last, or start on an empty view.'
					>
						<Select
							value={settings.startupConnectionMode || 'auto'}
							onValueChange={(value) => {
								const mode = value as SettingsState['startupConnectionMode']
								updateSettings({
									startupConnectionMode: mode,
									restoreLastConnection: mode === 'auto'
								})
							}}
						>
							<SelectTrigger
								id='connections-startup-select'
								className='h-7 w-48 text-xs'
							>
								<SelectValue placeholder='Select startup mode' />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value='auto'>Last used connection</SelectItem>
								<SelectItem value='empty'>Start empty</SelectItem>
							</SelectContent>
						</Select>
					</SettingRow>
					<SettingRow
						focusId='connections-restore-tabs'
						label='Restore tabs on launch'
						labelId='connections-tabs-label'
						help='Reopens the tables and query tabs from your last session. Pinned tabs always restore.'
					>
						<Switch
							aria-labelledby='connections-tabs-label'
							checked={settings.restoreTabsOnLaunch}
							onCheckedChange={(checked) =>
								updateSetting('restoreTabsOnLaunch', checked)
							}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Confirmations'>
				<SettingCard>
					<SettingRow
						focusId='connections-confirm-delete'
						label='Confirm before delete'
						labelId='connections-confirm-label'
						help='Asks before deleting rows in the data grid and in SQL console results.'
					>
						<Switch
							aria-labelledby='connections-confirm-label'
							checked={settings.confirmBeforeDelete}
							onCheckedChange={(checked) =>
								updateSetting('confirmBeforeDelete', checked)
							}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>
		</>
	)
}

export function PrivacyScreen() {
	const { settings, updateSetting } = useSettings()
	const { sharing, setSharing } = useAnalyticsSharing()
	return (
		<>
			<SettingGroup label='Data on screen'>
				<SettingCard>
					<SettingRow
						focusId='privacy-mask'
						label='Privacy mode'
						labelId='privacy-mask-label'
						help="Hides every cell value in tables and query results behind ••••••. Tables, columns and queries stay visible; data becomes read-only and can't be copied or exported."
					>
						<Switch
							aria-labelledby='privacy-mask-label'
							checked={settings.privacyMaskData}
							onCheckedChange={(checked) => updateSetting('privacyMaskData', checked)}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Stored on this device'>
				<SettingCard>
					<SettingRow
						focusId='privacy-persist-snapshots'
						label='Remember table contents'
						labelId='privacy-snapshots-label'
						help='Caches the last viewed page of each table so it reappears instantly after a restart. Row values are stored in plain text; turning this off, or turning on Privacy mode, removes the cache.'
					>
						<Switch
							aria-labelledby='privacy-snapshots-label'
							checked={settings.persistTableSnapshots}
							onCheckedChange={(checked) =>
								updateSetting('persistTableSnapshots', checked)
							}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Reporting'>
				<SettingCard>
					<SettingRow
						focusId='privacy-analytics'
						label='Share anonymous usage data'
						labelId='privacy-analytics-label'
						help='Sends anonymous page views and app events to help prioritise work. Turning this off stops them on this device.'
					>
						<Switch
							aria-labelledby='privacy-analytics-label'
							checked={sharing}
							onCheckedChange={setSharing}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>
		</>
	)
}
