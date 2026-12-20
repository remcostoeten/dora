import { ArrowUpRight, Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { siteConfig } from '@studio/config/site'
import { getEnv } from '@studio/core/env'
import { isTauriRuntime } from '@studio/core/platform'
import { replayTour } from '@studio/features/onboarding'
import { CURRENT_VERSION } from '@studio/features/sidebar/changelog-data'
import { Button } from '@studio/shared/ui/button'
import { SettingCard, SettingGroup, SettingRow } from '../components/setting-primitives'

function ExternalLink({ href, children }: { href: string; children: string }) {
	return (
		<a
			href={href}
			target='_blank'
			rel='noreferrer'
			className='settings-button inline-flex items-center gap-1.5'
		>
			{children}
			<ArrowUpRight className='h-3 w-3 text-muted-foreground' />
		</a>
	)
}

export function AboutScreen() {
	const [copied, setCopied] = useState(false)
	const desktop = isTauriRuntime()
	const buildSha = desktop ? getEnv('VITE_BUILD_SHA') : undefined
	const version = buildSha ? `${CURRENT_VERSION} (${buildSha.slice(0, 7)})` : CURRENT_VERSION

	async function handleCopyVersionInfo() {
		const runtime = desktop ? 'Desktop (Tauri)' : 'Web'
		const platform = typeof navigator !== 'undefined' ? navigator.platform : 'unknown'
		const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'
		const info = [
			`Dora v${version}`,
			`Runtime: ${runtime}`,
			`Platform: ${platform}`,
			`User-Agent: ${ua}`
		].join('\n')
		try {
			await navigator.clipboard.writeText(info)
			setCopied(true)
			window.setTimeout(() => setCopied(false), 1800)
		} catch {
			// Ignore clipboard failures
		}
	}

	return (
		<>
			<SettingGroup label='App'>
				<SettingCard>
					<SettingRow
						focusId='about-version'
						label='Version'
						badge={desktop ? 'Desktop' : 'Web'}
						help='The installed Dora version.'
					>
						<span className='font-mono text-xs tabular-nums text-foreground'>
							v{version}
						</span>
						<Button
							variant='outline'
							size='sm'
							onClick={handleCopyVersionInfo}
							className='h-7 gap-1.5 px-2.5 text-xs'
						>
							{copied ? (
								<>
									<Check className='h-3.5 w-3.5' />
									Copied
								</>
							) : (
								<>
									<Copy className='h-3.5 w-3.5' />
									Copy info
								</>
							)}
						</Button>
					</SettingRow>
					<SettingRow
						focusId='about-changelog'
						label='Changelog'
						help='What changed in each release, on GitHub.'
					>
						<ExternalLink href={siteConfig.links.releases}>Releases</ExternalLink>
					</SettingRow>
					<SettingRow
						focusId='about-tour'
						label='Welcome tour'
						help='Walks through the data viewer, SQL console, schema view and settings again.'
					>
						<Button
							variant='outline'
							size='sm'
							onClick={() => replayTour()}
							className='h-7 text-xs'
						>
							Show tour
						</Button>
					</SettingRow>
				</SettingCard>
			</SettingGroup>

			<SettingGroup label='Project'>
				<SettingCard>
					<SettingRow
						focusId='about-source'
						label='Source code'
						help='Dora is free and open source under the GPL-3.0 licence.'
					>
						<ExternalLink href={siteConfig.links.github}>GitHub</ExternalLink>
					</SettingRow>
					<SettingRow
						focusId='about-issues'
						label='Report a problem'
						help='Open an issue with steps to reproduce it.'
					>
						<ExternalLink href={siteConfig.links.issues}>Issues</ExternalLink>
					</SettingRow>
				</SettingCard>
			</SettingGroup>
		</>
	)
}
