import { useState } from 'react'
import { useSettings, type EditorTabSize, type SettingsState } from '@studio/core/settings'
import { resolveEffectiveTheme } from '@studio/shared/lib/appearance-store'
import { SegmentedControl } from '@studio/shared/ui/segmented-control'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectSeparator,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import { Slider } from '@studio/shared/ui/slider'
import { Switch } from '@studio/shared/ui/switch'
import { EditorPreview } from '../components/editor-preview'
import {
	SettingCard,
	SettingGroup,
	SettingRow,
	UnfilteredOnly
} from '../components/setting-primitives'
import { useAppearanceSettings } from '../use-appearance'

const FONT_SIZE_LIMITS = { min: 10, max: 24 }

export function EditorScreen() {
	const { settings, updateSetting } = useSettings()
	const { settings: appearance } = useAppearanceSettings()
	const effectiveAppTheme = resolveEffectiveTheme(appearance)
	const [fontSizeDraft, setFontSizeDraft] = useState<number | null>(null)
	const fontSize = fontSizeDraft ?? settings.editorFontSize

	return (
		<>
			<SettingGroup label='Text & syntax'>
				<SettingCard>
					<SettingRow
						focusId='editor-font-size'
						label='Font size'
						labelId='editor-font-size-label'
						help='Size of text in the SQL editor.'
					>
						<span className='text-2xs text-muted-foreground'>A</span>
						<Slider
							aria-labelledby='editor-font-size-label'
							className='w-40'
							value={[fontSize]}
							min={FONT_SIZE_LIMITS.min}
							max={FONT_SIZE_LIMITS.max}
							step={1}
							onValueChange={([value]) => setFontSizeDraft(value)}
							onValueCommit={([value]) => {
								setFontSizeDraft(null)
								updateSetting('editorFontSize', value)
							}}
						/>
						<span className='text-base leading-none text-muted-foreground'>A</span>
						<output className='min-w-11 text-right font-mono text-xs tabular-nums text-foreground'>
							{fontSize}px
						</output>
					</SettingRow>

					<SettingRow
						focusId='editor-syntax-theme'
						label='Syntax theme'
						htmlFor='editor-syntax-theme-select'
						help='Colors used for SQL highlighting. Auto follows the active app theme.'
					>
						<Select
							value={settings.editorTheme}
							onValueChange={(value) =>
								updateSetting('editorTheme', value as SettingsState['editorTheme'])
							}
						>
							<SelectTrigger
								id='editor-syntax-theme-select'
								className='h-7 w-48 text-xs'
							>
								<SelectValue placeholder='Select theme' />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value='auto'>Auto (Follow app theme)</SelectItem>
								<SelectItem value='vs'>Light (Default)</SelectItem>
								<SelectItem value='vs-dark'>Dark (Default)</SelectItem>
								<SelectSeparator />
								<SelectItem value='dracula'>Dracula</SelectItem>
								<SelectItem value='nord'>Nord</SelectItem>
								<SelectItem value='monokai'>Monokai</SelectItem>
								<SelectItem value='github-dark'>GitHub Dark</SelectItem>
								<SelectItem value='github-light'>GitHub Light</SelectItem>
							</SelectContent>
						</Select>
					</SettingRow>

					<SettingRow
						focusId='editor-font-ligatures'
						label='Font ligatures'
						labelId='editor-ligatures-label'
						help='Combine multi-character operators like !=, >=, and -> when supported by the monospace font.'
					>
						<Switch
							aria-labelledby='editor-ligatures-label'
							checked={settings.editorFontLigatures}
							onCheckedChange={(checked) =>
								updateSetting('editorFontLigatures', checked)
							}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Formatting & display'>
				<SettingCard>
					<SettingRow
						focusId='editor-tab-size'
						label='Tab size'
						labelId='editor-tab-size-label'
						help='Number of spaces inserted for each indentation level.'
					>
						<SegmentedControl
							label='Tab size'
							value={String(settings.editorTabSize)}
							options={[
								{ value: '2', label: '2 spaces' },
								{ value: '4', label: '4 spaces' }
							]}
							onChange={(value) =>
								updateSetting('editorTabSize', Number(value) as EditorTabSize)
							}
						/>
					</SettingRow>

					<SettingRow
						focusId='editor-word-wrap'
						label='Word wrap'
						labelId='editor-word-wrap-label'
						help='Wrap long SQL statements at the editor viewport edge.'
					>
						<Switch
							aria-labelledby='editor-word-wrap-label'
							checked={settings.editorWordWrap}
							onCheckedChange={(checked) => updateSetting('editorWordWrap', checked)}
						/>
					</SettingRow>

					<SettingRow
						focusId='editor-line-numbers'
						label='Line numbers'
						labelId='editor-line-numbers-label'
						help='Show line numbers in the left gutter.'
					>
						<Switch
							aria-labelledby='editor-line-numbers-label'
							checked={settings.editorLineNumbers}
							onCheckedChange={(checked) =>
								updateSetting('editorLineNumbers', checked)
							}
						/>
					</SettingRow>

					<SettingRow
						focusId='editor-minimap'
						label='Minimap'
						labelId='editor-minimap-label'
						help='Show a scaled code overview along the right scrollbar.'
					>
						<Switch
							aria-labelledby='editor-minimap-label'
							checked={settings.editorMinimap}
							onCheckedChange={(checked) => updateSetting('editorMinimap', checked)}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Behavior'>
				<SettingCard>
					<SettingRow
						focusId='editor-vim-keybindings'
						label='Vim keybindings'
						labelId='editor-vim-label'
						help='Modal editing with Vim motions and commands in the SQL editor.'
					>
						<Switch
							aria-labelledby='editor-vim-label'
							checked={settings.enableVimMode}
							onCheckedChange={(checked) => updateSetting('enableVimMode', checked)}
						/>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<UnfilteredOnly>
				<SettingGroup label='Preview' help='Updates as you change the settings above.'>
					<EditorPreview
						fontSize={fontSize}
						theme={settings.editorTheme}
						vim={settings.enableVimMode}
						appTheme={effectiveAppTheme}
						tabSize={settings.editorTabSize}
						wordWrap={settings.editorWordWrap}
						lineNumbers={settings.editorLineNumbers}
						fontLigatures={settings.editorFontLigatures}
					/>
				</SettingGroup>
			</UnfilteredOnly>
		</>
	)
}
