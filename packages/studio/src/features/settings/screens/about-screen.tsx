import { ArrowUpRight } from 'lucide-react'
import { siteConfig } from '@studio/config/site'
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
	return (
		<>
			<SettingGroup label='App'>
				<SettingCard>
					<SettingRow
						focusId='about-version'
						label='Version'
						help='The installed Dora version.'
					>
						<span className='font-mono text-xs tabular-nums text-foreground'>
							v{CURRENT_VERSION}
						</span>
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
