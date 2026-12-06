import type { ReactNode } from 'react'
import { AiUsageSection } from '@studio/features/ai-assistant/ai-usage-section'
import { OllamaModelsSection } from '@studio/features/ai-assistant/ollama-models-section'
import { useAiSelection } from '@studio/features/ai-assistant/ai-selection-store'
import { UpdateSection } from '@studio/features/updater/update-section'
import { AiKeysSection } from '@studio/features/sidebar/components/ai-keys-section'
import { BuildCacheSection } from '@studio/features/sidebar/components/build-cache-section'
import { StorageSection } from '@studio/features/sidebar/components/storage-section'
import {
	SettingCard,
	SettingGroup,
	isRowVisible,
	useSettingsFilter
} from '../components/setting-primitives'
import { AiProviderScreen } from './ai-provider-screen'

function Embedded({ children, focusId }: { children: ReactNode; focusId: string }) {
	const filter = useSettingsFilter()
	if (!isRowVisible(filter, focusId)) return null
	return (
		<SettingCard className='settings-embedded'>
			<div tabIndex={-1} data-settings-focus={focusId} className='outline-none'>
				{children}
			</div>
		</SettingCard>
	)
}

function showKeys() {
	const node = document.querySelector<HTMLElement>('[data-settings-focus="ai-keys"]')
	if (!node) return
	node.scrollIntoView({ block: 'start', behavior: 'smooth' })
	node.focus({ preventScroll: true })
}

export function AiProvidersScreen() {
	const selection = useAiSelection()
	return (
		<>
			<AiProviderScreen onShowKeys={showKeys} />
			<SettingGroup>
				<Embedded focusId='ai-keys'>
					<AiKeysSection activeProvider={selection.provider} />
				</Embedded>
			</SettingGroup>
		</>
	)
}

export function AiModelsScreen() {
	return (
		<>
			<SettingGroup label='Local models'>
				<Embedded focusId='ai-local-models'>
					<OllamaModelsSection />
				</Embedded>
			</SettingGroup>
			<SettingGroup label='Usage'>
				<Embedded focusId='ai-usage'>
					<AiUsageSection />
				</Embedded>
			</SettingGroup>
		</>
	)
}

export function MaintenanceScreen() {
	return (
		<>
			<SettingGroup label='Updates'>
				<Embedded focusId='maintenance-updates'>
					<UpdateSection />
				</Embedded>
			</SettingGroup>
			<SettingGroup>
				<Embedded focusId='maintenance-storage'>
					<StorageSection />
				</Embedded>
			</SettingGroup>
			<SettingGroup>
				<Embedded focusId='maintenance-build-cache'>
					<BuildCacheSection />
				</Embedded>
			</SettingGroup>
		</>
	)
}
