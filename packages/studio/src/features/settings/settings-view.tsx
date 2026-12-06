import { AgentAccessScreen } from '@studio/features/agent-access'
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
	type ReactNode
} from 'react'
import { RotateCcw, SearchX } from 'lucide-react'
import { useSettings } from '@studio/core/settings'
import { useEffectiveShortcuts } from '@studio/core/shortcuts'
import { Highlight, SettingsFilterProvider } from './components/setting-primitives'
import { SettingsNav } from './components/settings-nav'
import { buildSearchFilter, searchSettings } from './search'
import {
	AI_SECTION_IDS,
	SETTINGS_GROUPS,
	SETTINGS_SECTIONS,
	groupLabelOf,
	type SettingsSectionId
} from './sections'
import { AboutScreen } from './screens/about-screen'
import { AppearanceScreen } from './screens/appearance-screen'
import { EditorScreen } from './screens/editor-screen'
import { AiModelsScreen, AiProvidersScreen, MaintenanceScreen } from './screens/embedded-screens'
import { IntegrationsScreen } from './screens/integrations-screen'
import { KeybindingsScreen } from './screens/keybindings-screen'
import {
	ConnectionsScreen,
	DataGridScreen,
	GeneralScreen,
	PrivacyScreen
} from './screens/preference-screens'
import { useSectionReset } from './use-section-reset'
import './settings.css'

type Props = {
	windowControls?: ReactNode
	initialSection?: SettingsSectionId
	highlightSection?: SettingsSectionId
}

const FOCUSABLE =
	'button:not([disabled]), input:not([disabled]), [role="slider"], [role="switch"], [role="radio"][aria-checked="true"]'

const ALL_SECTION_IDS = SETTINGS_GROUPS.flatMap((group) => group.items)

const DEFAULT_SECTION: SettingsSectionId = 'general'

const SPY_OFFSET = 32

function knownSection(id: string | undefined) {
	return ALL_SECTION_IDS.find((sectionId) => sectionId === id)
}

function isTypingTarget(target: EventTarget | null) {
	if (!(target instanceof HTMLElement)) return false
	return (
		target.isContentEditable ||
		target.closest('input, textarea, select, [role="textbox"], .monaco-editor') !== null
	)
}

function flash(node: HTMLElement, className: string, duration: number) {
	node.classList.remove(className)
	void node.offsetWidth
	node.classList.add(className)
	window.setTimeout(() => node.classList.remove(className), duration)
}

function sectionNode(body: HTMLElement | null, id: SettingsSectionId) {
	return body?.querySelector<HTMLElement>(`[data-settings-section="${id}"]`) ?? null
}

function renderScreen(id: SettingsSectionId) {
	switch (id) {
		case 'general':
			return <GeneralScreen />
		case 'appearance':
			return <AppearanceScreen />
		case 'editor':
			return <EditorScreen />
		case 'data-grid':
			return <DataGridScreen />
		case 'keybindings':
			return <KeybindingsScreen />
		case 'connections':
			return <ConnectionsScreen />
		case 'integrations':
			return <IntegrationsScreen />
		case 'agent-access':
			return <AgentAccessScreen />
		case 'ai-providers':
			return <AiProvidersScreen />
		case 'ai-models':
			return <AiModelsScreen />
		case 'privacy':
			return <PrivacyScreen />
		case 'maintenance':
			return <MaintenanceScreen />
		case 'about':
			return <AboutScreen />
	}
}

function SectionReset({ section }: { section: SettingsSectionId }) {
	const reset = useSectionReset(section)
	if (!reset) return null
	const { changed } = reset
	return (
		<div className='flex shrink-0 items-center gap-2.5' data-tauri-drag-region='false'>
			{changed > 0 ? (
				<span className='inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground'>
					<span className='h-1.5 w-1.5 rounded-full bg-foreground/70' />
					{changed} changed
				</span>
			) : null}
			<button
				type='button'
				disabled={changed === 0}
				onClick={reset.reset}
				className='settings-button inline-flex items-center gap-1.5 disabled:opacity-50'
			>
				<RotateCcw className='h-3 w-3' />
				Restore defaults
			</button>
		</div>
	)
}

export function SettingsView({
	windowControls,
	initialSection: requestedSection,
	highlightSection: requestedHighlight
}: Props = {}) {
	const initialSection = knownSection(requestedSection)
	const highlightSection = knownSection(requestedHighlight)
	const { settings } = useSettings()
	const shortcuts = useEffectiveShortcuts()
	const [activeSection, setActiveSection] = useState<SettingsSectionId>(
		highlightSection ?? initialSection ?? DEFAULT_SECTION
	)
	const [query, setQuery] = useState('')
	const searchRef = useRef<HTMLInputElement>(null)
	const bodyRef = useRef<HTMLDivElement>(null)
	const quietUntil = useRef(0)

	const searching = query.trim().length > 0

	const sections = useMemo(
		() => ALL_SECTION_IDS.filter((id) => !(settings.hideAi && AI_SECTION_IDS.has(id))),
		[settings.hideAi]
	)

	const filter = useMemo(() => {
		if (!searching) return null
		const visible = new Set(sections)
		const results = searchSettings(query, shortcuts).filter((result) =>
			visible.has(result.sectionId)
		)
		return buildSearchFilter(results)
	}, [searching, query, shortcuts, sections])

	const matchCounts = useMemo(() => {
		if (!filter) return null
		const counts = new Map<SettingsSectionId, number>()
		for (const id of filter.sections) counts.set(id, filter.rows.get(id)?.size ?? 0)
		return counts
	}, [filter])

	const rendered = filter
		? sections.filter((id) => filter.sections.has(id))
		: sections.filter((id) => id === activeSection)

	const updateActiveFromScroll = useCallback(() => {
		if (performance.now() < quietUntil.current) return
		const body = bodyRef.current
		if (!body) return
		const nodes = Array.from(body.querySelectorAll<HTMLElement>('[data-settings-section]'))
		if (nodes.length < 2) return
		const threshold = body.getBoundingClientRect().top + SPY_OFFSET
		let current = nodes[0]
		for (const node of nodes) {
			if (node.getBoundingClientRect().top <= threshold) current = node
		}
		if (body.scrollTop + body.clientHeight >= body.scrollHeight - 2) {
			current = nodes[nodes.length - 1]
		}
		const id = current.dataset.settingsSection as SettingsSectionId | undefined
		if (id) setActiveSection(id)
	}, [])

	useEffect(() => {
		const body = bodyRef.current
		if (!body || !searching) return
		let frame = 0
		function onScroll() {
			window.cancelAnimationFrame(frame)
			frame = window.requestAnimationFrame(updateActiveFromScroll)
		}
		body.addEventListener('scroll', onScroll, { passive: true })
		return () => {
			body.removeEventListener('scroll', onScroll)
			window.cancelAnimationFrame(frame)
		}
	}, [searching, updateActiveFromScroll])

	useEffect(() => {
		if (initialSection) setActiveSection(initialSection)
	}, [initialSection])

	useEffect(() => {
		if (!highlightSection) return
		setQuery('')
		setActiveSection(highlightSection)
		const frame = window.requestAnimationFrame(() => {
			const node = sectionNode(bodyRef.current, highlightSection)
			if (node) flash(node, 'settings-section-highlight', 2400)
		})
		return () => window.cancelAnimationFrame(frame)
	}, [highlightSection])

	useEffect(() => {
		if (searching) return
		bodyRef.current?.scrollTo({ top: 0 })
	}, [activeSection, searching])

	useEffect(() => {
		if (!searching) return
		bodyRef.current?.scrollTo({ top: 0 })
		const frame = window.requestAnimationFrame(updateActiveFromScroll)
		return () => window.cancelAnimationFrame(frame)
	}, [query, searching, updateActiveFromScroll])

	useEffect(() => {
		if (!sections.includes(activeSection)) setActiveSection(sections[0] ?? DEFAULT_SECTION)
	}, [activeSection, sections])

	useEffect(() => {
		function handleKeyDown(event: globalThis.KeyboardEvent) {
			const recording = document.querySelector('[data-shortcut-recording="true"]') !== null
			const find = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f'
			const slash =
				!event.metaKey && !event.ctrlKey && !event.altKey && event.key === '/' && !recording
			if (!find && !slash) return
			if (slash && isTypingTarget(event.target)) return
			const input = searchRef.current
			if (!input || input.closest('[hidden], [inert], [aria-hidden="true"]')) return
			event.preventDefault()
			input.focus()
			input.select()
		}
		window.addEventListener('keydown', handleKeyDown)
		return () => window.removeEventListener('keydown', handleKeyDown)
	}, [])

	const goToSection = useCallback(
		(id: SettingsSectionId) => {
			setActiveSection(id)
			if (!searching) return
			const body = bodyRef.current
			const node = sectionNode(body, id)
			if (!body || !node) return
			quietUntil.current = performance.now() + 120
			const offset = node.getBoundingClientRect().top - body.getBoundingClientRect().top
			body.scrollTo({ top: body.scrollTop + offset })
		},
		[searching]
	)

	function jumpToFirstMatch() {
		const row = bodyRef.current?.querySelector<HTMLElement>('[data-settings-focus]')
		if (!row) return
		row.scrollIntoView({ block: 'center' })
		flash(row, 'settings-row-flash', 1700)
		const control = row.querySelector<HTMLElement>(FOCUSABLE)
		;(control ?? row).focus({ preventScroll: true })
	}

	function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key === 'Escape') {
			if (!query) return
			event.preventDefault()
			setQuery('')
			return
		}
		if (event.key === 'Enter' || event.key === 'ArrowDown') {
			event.preventDefault()
			jumpToFirstMatch()
		}
	}

	function renderSection(id: SettingsSectionId) {
		const section = SETTINGS_SECTIONS[id]
		const rows = filter ? (filter.rows.get(id) ?? null) : null
		return (
			<section key={id} data-settings-section={id} className='settings-section'>
				<header className='pb-4'>
					{searching ? (
						<span className='settings-eyebrow mb-1.5 block'>{groupLabelOf(id)}</span>
					) : null}
					<h2
						className={
							searching
								? 'text-sm font-semibold tracking-tight text-foreground'
								: 'text-[17px] font-semibold tracking-tight text-foreground'
						}
					>
						<Highlight text={section.title} query={query} />
					</h2>
					<p className='mt-1 text-xs text-muted-foreground'>{section.description}</p>
				</header>
				<SettingsFilterProvider value={{ query, rows }}>
					{renderScreen(id)}
				</SettingsFilterProvider>
			</section>
		)
	}

	const crumbSection = SETTINGS_SECTIONS[activeSection]

	return (
		<div className='settings-view flex h-full min-h-0 overflow-hidden bg-background'>
			<SettingsNav
				query={query}
				onQueryChange={setQuery}
				onSearchKeyDown={handleSearchKeyDown}
				searchRef={searchRef}
				activeSection={activeSection}
				sections={sections}
				matchCounts={matchCounts}
				total={filter?.total ?? 0}
				onSelect={goToSection}
			/>

			<main className='flex min-h-0 min-w-0 flex-1 flex-col'>
				<header className='settings-topbar gap-3' data-tauri-drag-region='true'>
					<nav
						aria-label='Settings breadcrumb'
						className='flex min-w-0 flex-1 items-center gap-1.5 truncate text-xs text-muted-foreground'
					>
						<span>Settings</span>
						<span className='text-muted-foreground/50'>/</span>
						<span className='font-medium text-foreground'>
							{searching ? 'Search' : crumbSection.title}
						</span>
					</nav>
					{searching ? null : <SectionReset section={activeSection} />}
					{windowControls ? (
						<div className='shrink-0' data-tauri-drag-region='false'>
							{windowControls}
						</div>
					) : null}
				</header>

				<div
					ref={bodyRef}
					data-settings-searching={searching ? 'true' : undefined}
					className='settings-body @container min-h-0 flex-1 overflow-y-auto'
				>
					<div className='mx-auto w-full max-w-[760px] px-8 pb-28 pt-7'>
						{searching && filter && filter.total > 0 ? (
							<p className='mb-4 text-xs text-muted-foreground'>
								{`${filter.total} ${filter.total === 1 ? 'match' : 'matches'} for “${query.trim()}”`}
							</p>
						) : null}

						{rendered.length === 0 ? (
							<div className='flex flex-col items-center py-16 text-center'>
								<span className='grid h-9 w-9 place-items-center rounded-lg bg-secondary text-muted-foreground'>
									<SearchX className='h-4 w-4' />
								</span>
								<h4 className='mt-3 text-[13px] font-semibold text-foreground'>
									No settings match “{query.trim()}”
								</h4>
								<p className='mt-1 text-xs text-muted-foreground'>
									Try a broader term like “theme”, “key” or “cache”.
								</p>
								<button
									type='button'
									onClick={() => {
										setQuery('')
										searchRef.current?.focus()
									}}
									className='settings-button mt-3.5'
								>
									Clear search
								</button>
							</div>
						) : (
							rendered.map(renderSection)
						)}
					</div>
				</div>
			</main>
		</div>
	)
}

export const SettingsPanel = SettingsView
