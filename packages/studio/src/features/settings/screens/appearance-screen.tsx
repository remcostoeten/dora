import { Check, RotateCcw } from 'lucide-react'
import { isMacOS } from '@studio/components/window-controls'
import { isTauriRuntime } from '@studio/core/platform'
import { useSettings } from '@studio/core/settings'
import { useUiZoom } from '@studio/shared/hooks/use-ui-zoom'
import {
	LIGHT_THEMES,
	resolveEffectiveTheme,
	type FontPair,
	type Theme,
	type UiDensity
} from '@studio/shared/lib/appearance-store'
import { loadFontPair } from '@studio/shared/lib/font-loader'
import { ZOOM_LIMITS } from '@studio/shared/lib/ui-zoom'
import { Button } from '@studio/shared/ui/button'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import { Slider } from '@studio/shared/ui/slider'
import { Switch } from '@studio/shared/ui/switch'
import { cn } from '@studio/shared/utils/cn'
import {
	RadioGrid,
	SegmentedControl,
	SettingCard,
	SettingGroup,
	SettingRow
} from '../components/setting-primitives'
import { useAppearanceSettings } from '../use-appearance'

type Hsl = [number, number, number]

type ThemeOption = {
	value: Theme
	name: string
	tinted: boolean
	background: Hsl
	sidebar: Hsl
	border: Hsl
	muted: Hsl
	foreground: Hsl
	primary: Hsl
}

type FontOption = {
	value: FontPair
	name: string
	pairing: string
	sans: string
	mono: string
}

const THEME_OPTIONS: ThemeOption[] = [
	{
		value: 'dark',
		name: 'Classic Dark',
		tinted: false,
		background: [0, 0, 6.7],
		sidebar: [0, 0, 6.7],
		border: [0, 0, 19],
		muted: [0, 0, 19],
		foreground: [0, 0, 95],
		primary: [0, 0, 98]
	},
	{
		value: 'light',
		name: 'Light',
		tinted: false,
		background: [0, 0, 100],
		sidebar: [0, 0, 98],
		border: [0, 0, 89.8],
		muted: [0, 0, 90],
		foreground: [0, 0, 3.9],
		primary: [0, 0, 9]
	},
	{
		value: 'midnight',
		name: 'Midnight',
		tinted: true,
		background: [226, 25, 10],
		sidebar: [226, 25, 9],
		border: [226, 25, 22],
		muted: [226, 25, 22],
		foreground: [226, 25, 98],
		primary: [244, 75, 65]
	},
	{
		value: 'forest',
		name: 'Forest',
		tinted: true,
		background: [150, 20, 8],
		sidebar: [150, 25, 7],
		border: [150, 20, 20],
		muted: [150, 20, 20],
		foreground: [150, 20, 95],
		primary: [142, 70, 50]
	},
	{
		value: 'bloom',
		name: 'Bloom',
		tinted: true,
		background: [280, 14, 8],
		sidebar: [280, 16, 7],
		border: [280, 14, 20],
		muted: [280, 14, 20],
		foreground: [300, 15, 96],
		primary: [353, 60, 78]
	},
	{
		value: 'claude',
		name: 'Claude Light',
		tinted: true,
		background: [32, 30, 96],
		sidebar: [32, 25, 94],
		border: [32, 18, 85],
		muted: [32, 20, 86],
		foreground: [25, 10, 15],
		primary: [25, 70, 50]
	},
	{
		value: 'claude-dark',
		name: 'Claude Dark',
		tinted: true,
		background: [30, 15, 12],
		sidebar: [30, 15, 10],
		border: [30, 15, 24],
		muted: [30, 15, 24],
		foreground: [30, 30, 96],
		primary: [25, 70, 50]
	},
	{
		value: 'night',
		name: 'Night',
		tinted: false,
		background: [0, 0, 0],
		sidebar: [0, 0, 0],
		border: [0, 0, 15],
		muted: [0, 0, 18],
		foreground: [0, 0, 93],
		primary: [0, 0, 98]
	}
]

const LIGHT_THEME_OPTIONS = THEME_OPTIONS.filter((option) => LIGHT_THEMES.has(option.value))
const DARK_THEME_OPTIONS = THEME_OPTIONS.filter((option) => !LIGHT_THEMES.has(option.value))

const FONT_OPTIONS: FontOption[] = [
	{
		value: 'system',
		name: 'System',
		pairing: 'Inter + JetBrains Mono',
		sans: "'Inter', system-ui, sans-serif",
		mono: "'JetBrains Mono', monospace"
	},
	{
		value: 'serif',
		name: 'Serif',
		pairing: 'Merriweather + Fira Code',
		sans: "'Merriweather', Georgia, serif",
		mono: "'Fira Code', monospace"
	},
	{
		value: 'compact',
		name: 'Modern',
		pairing: 'IBM Plex Sans + Mono',
		sans: "'IBM Plex Sans', system-ui, sans-serif",
		mono: "'IBM Plex Mono', monospace"
	},
	{
		value: 'playful',
		name: 'Playful',
		pairing: 'Nunito + Source Code Pro',
		sans: "'Nunito', system-ui, sans-serif",
		mono: "'Source Code Pro', monospace"
	},
	{
		value: 'technical',
		name: 'Technical',
		pairing: 'Roboto + Roboto Mono',
		sans: "'Roboto', system-ui, sans-serif",
		mono: "'Roboto Mono', monospace"
	},
	{
		value: 'vintage',
		name: 'Vintage',
		pairing: 'Space Grotesk + Space Mono',
		sans: "'Space Grotesk', system-ui, sans-serif",
		mono: "'Space Mono', monospace"
	}
]

function hsl([h, s, l]: Hsl, shift: number, tinted: boolean, alpha?: number) {
	const hue = tinted && s > 0 ? (h + shift) % 360 : h
	return alpha === undefined ? `hsl(${hue} ${s}% ${l}%)` : `hsl(${hue} ${s}% ${l}% / ${alpha})`
}

function ThemeSwatch({
	option,
	shift,
	checked
}: {
	option: ThemeOption
	shift: number
	checked: boolean
}) {
	const paint = (color: Hsl, alpha?: number) => hsl(color, shift, option.tinted, alpha)
	const line = paint(option.foreground, 0.14)
	return (
		<span
			aria-hidden='true'
			className='relative flex h-[50px] w-full overflow-hidden rounded-[5px]'
			style={{
				backgroundColor: paint(option.background),
				boxShadow: `inset 0 0 0 1px ${paint(option.border)}`
			}}
		>
			<span
				className='flex w-[22%] flex-col gap-[3px] px-[3px] py-[7px]'
				style={{ backgroundColor: paint(option.sidebar) }}
			>
				<i
					className='block h-[3px] rounded-sm'
					style={{ backgroundColor: paint(option.primary) }}
				/>
				<i className='block h-[3px] rounded-sm' style={{ backgroundColor: line }} />
				<i className='block h-[3px] rounded-sm' style={{ backgroundColor: line }} />
			</span>
			<span className='flex min-w-0 flex-1 flex-col gap-1 p-[7px]'>
				<i
					className='mb-0.5 block h-1 w-1/3 rounded-sm'
					style={{ backgroundColor: paint(option.primary) }}
				/>
				<i className='block h-[3px] rounded-sm' style={{ backgroundColor: line }} />
				<i className='block h-[3px] w-[70%] rounded-sm' style={{ backgroundColor: line }} />
				<i className='block h-[3px] rounded-sm' style={{ backgroundColor: line }} />
			</span>
			<span
				className={cn(
					'absolute bottom-1 right-1 grid h-3.5 w-3.5 place-items-center rounded-full transition-[opacity,transform] duration-150',
					checked ? 'scale-100 opacity-100' : 'scale-75 opacity-0'
				)}
				style={{ backgroundColor: paint(option.primary), color: paint(option.background) }}
			>
				<Check className='h-[9px] w-[9px]' strokeWidth={3} />
			</span>
		</span>
	)
}

export function AppearanceScreen() {
	const { settings, update } = useAppearanceSettings()
	const effectiveTheme = resolveEffectiveTheme(settings)
	const current = THEME_OPTIONS.find((option) => option.value === effectiveTheme)
	const { settings: appSettings, updateSetting } = useSettings()
	const { zoom, setZoom } = useUiZoom()
	const desktop = isTauriRuntime()
	const zoomPercent = Math.round(zoom * 100)

	async function changeFont(fontPair: FontPair) {
		await loadFontPair(fontPair)
		update({ fontPair })
	}

	function shiftHelp() {
		if (!current) return 'Rotates the hue of tinted themes.'
		if (!current.tinted) {
			return `${current.name} is neutral. The shift shows on Midnight, Forest, Bloom and both Claude themes.`
		}
		return settings.hueShift
			? `Rotates every tint of ${current.name} by ${settings.hueShift}°.`
			: `Rotates every tint of ${current.name}.`
	}

	return (
		<>
			<SettingGroup label='Color'>
				<SettingCard>
					<SettingRow
						focusId='appearance-follow-system'
						label='Follow system theme'
						labelId='appearance-follow-system-label'
						help='Switch automatically between your preferred light and dark themes when your OS changes appearance.'
					>
						<Switch
							aria-labelledby='appearance-follow-system-label'
							checked={settings.followSystem}
							onCheckedChange={(checked) => update({ followSystem: checked })}
						/>
					</SettingRow>

					{settings.followSystem ? (
						<SettingRow
							focusId='appearance-theme'
							label='System theme pair'
							help={`Currently using ${current?.name ?? effectiveTheme} based on your OS preference.`}
						>
							<div className='flex flex-wrap items-center gap-2'>
								<Select
									value={settings.lightTheme}
									onValueChange={(value) =>
										update({ lightTheme: value as Theme })
									}
								>
									<SelectTrigger
										aria-label='Light system theme'
										className='h-7 w-36 text-xs'
									>
										<SelectValue placeholder='Light theme' />
									</SelectTrigger>
									<SelectContent>
										{LIGHT_THEME_OPTIONS.map((option) => (
											<SelectItem key={option.value} value={option.value}>
												{option.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								<Select
									value={settings.darkTheme}
									onValueChange={(value) => update({ darkTheme: value as Theme })}
								>
									<SelectTrigger
										aria-label='Dark system theme'
										className='h-7 w-36 text-xs'
									>
										<SelectValue placeholder='Dark theme' />
									</SelectTrigger>
									<SelectContent>
										{DARK_THEME_OPTIONS.map((option) => (
											<SelectItem key={option.value} value={option.value}>
												{option.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						</SettingRow>
					) : (
						<SettingRow
							focusId='appearance-theme'
							label='Theme'
							labelId='appearance-theme-label'
							help='Applies to the whole app, including the editor and data grid.'
							stacked
						>
							<RadioGrid
								label='Theme'
								className='grid w-full grid-cols-4 gap-1.5 @[640px]:grid-cols-8'
							>
								{THEME_OPTIONS.map((option) => {
									const checked = settings.theme === option.value
									return (
										<button
											key={option.value}
											type='button'
											role='radio'
											aria-checked={checked}
											aria-label={option.name}
											tabIndex={checked ? 0 : -1}
											onClick={() => update({ theme: option.value })}
											className='settings-choice flex min-w-0 flex-col gap-1.5 p-[5px] pb-1.5'
										>
											<ThemeSwatch
												option={option}
												shift={settings.hueShift}
												checked={checked}
											/>
											<span className='truncate px-px text-[11.5px]'>
												{option.name}
											</span>
										</button>
									)
								})}
							</RadioGrid>
						</SettingRow>
					)}

					<SettingRow
						focusId='appearance-color-shift'
						label='Color shift'
						labelId='appearance-shift-label'
						help={shiftHelp()}
					>
						<Slider
							aria-labelledby='appearance-shift-label'
							className='w-40'
							value={[settings.hueShift]}
							min={0}
							max={360}
							step={1}
							onValueChange={([hueShift]) => update({ hueShift })}
						/>
						<output className='min-w-11 text-right font-mono text-xs tabular-nums text-foreground'>
							{settings.hueShift}°
						</output>
						<Button
							variant='ghost'
							size='sm'
							disabled={settings.hueShift === 0}
							onClick={() => update({ hueShift: 0 })}
							className='h-6 px-2 text-[11.5px] text-muted-foreground hover:text-foreground'
						>
							Reset
						</Button>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Typography'>
				<SettingCard>
					<SettingRow
						focusId='appearance-typography'
						label='App typography'
						labelId='appearance-typography-label'
						help='Font pairing for the interface and for code.'
						stacked
					>
						<RadioGrid
							label='App typography'
							className='grid w-full grid-cols-2 gap-1.5 @[640px]:grid-cols-3'
						>
							{FONT_OPTIONS.map((option) => {
								const checked = settings.fontPair === option.value
								return (
									<button
										key={option.value}
										type='button'
										role='radio'
										aria-checked={checked}
										tabIndex={checked ? 0 : -1}
										onClick={() => void changeFont(option.value)}
										className='settings-choice grid min-w-0 grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2.5 px-2.5 py-2'
									>
										<span
											className='text-lg font-semibold leading-none text-foreground'
											style={{ fontFamily: option.sans }}
										>
											Ag
										</span>
										<span className='min-w-0'>
											<span
												className='block truncate text-xs font-medium'
												style={{ fontFamily: option.sans }}
											>
												{option.name}
											</span>
											<span
												className='block truncate text-[11px] text-muted-foreground'
												style={{ fontFamily: option.mono }}
											>
												{option.pairing}
											</span>
										</span>
										<Check
											className={cn(
												'h-3.5 w-3.5 text-foreground transition-opacity duration-150',
												checked ? 'opacity-100' : 'opacity-0'
											)}
										/>
									</button>
								)
							})}
						</RadioGrid>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Interface'>
				<SettingCard>
					<SettingRow
						focusId='appearance-density'
						label='UI density'
						labelId='appearance-density-label'
						help='Controls spacing across sidebars, panels and toolbars.'
					>
						<SegmentedControl
							label='UI density'
							value={settings.density}
							options={[
								{ value: 'compact', label: 'Compact' },
								{ value: 'comfortable', label: 'Comfortable' },
								{ value: 'spacious', label: 'Spacious' }
							]}
							onChange={(value) => update({ density: value as UiDensity })}
						/>
					</SettingRow>
					<SettingRow
						focusId='appearance-zoom'
						label='Interface zoom'
						labelId='appearance-zoom-label'
						help='Scales the whole interface. Ctrl and + or -, or Ctrl and the scroll wheel, change it too.'
					>
						<Slider
							aria-labelledby='appearance-zoom-label'
							className='w-40'
							value={[zoomPercent]}
							min={ZOOM_LIMITS.min * 100}
							max={ZOOM_LIMITS.max * 100}
							step={ZOOM_LIMITS.step * 100}
							onValueChange={([percent]) => setZoom(percent / 100)}
						/>
						<output className='min-w-11 text-right font-mono text-xs tabular-nums text-foreground'>
							{zoomPercent}%
						</output>
						{zoomPercent !== 100 ? (
							<Button
								variant='ghost'
								size='sm'
								onClick={() => setZoom(1)}
								className='h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground'
							>
								<RotateCcw className='h-3 w-3' />
								Reset
							</Button>
						) : null}
					</SettingRow>
					{isMacOS() ? null : (
						<>
							<SettingRow
								focusId='appearance-window-controls'
								label='Window controls'
								labelId='appearance-window-label'
								help={
									desktop
										? 'Custom minimise, maximise and close buttons, or macOS-style traffic lights.'
										: 'Only available in the desktop app.'
								}
							>
								<fieldset disabled={!desktop} className='contents'>
									<SegmentedControl
										label='Window controls'
										value={appSettings.windowControlsStyle || 'custom'}
										options={[
											{ value: 'custom', label: 'Custom' },
											{ value: 'macos', label: 'macOS' }
										]}
										onChange={(value) =>
											updateSetting('windowControlsStyle', value)
										}
									/>
								</fieldset>
							</SettingRow>
							<SettingRow
								focusId='appearance-window-controls-position'
								label='Window controls position'
								labelId='appearance-window-position-label'
								help={
									desktop
										? 'Shows the window controls on the left or right side of the window.'
										: 'Only available in the desktop app.'
								}
							>
								<fieldset disabled={!desktop} className='contents'>
									<SegmentedControl
										label='Window controls position'
										value={appSettings.windowControlsPosition || 'right'}
										options={[
											{ value: 'left', label: 'Left' },
											{ value: 'right', label: 'Right' }
										]}
										onChange={(value) =>
											updateSetting('windowControlsPosition', value)
										}
									/>
								</fieldset>
							</SettingRow>
						</>
					)}
				</SettingCard>
			</SettingGroup>
		</>
	)
}
