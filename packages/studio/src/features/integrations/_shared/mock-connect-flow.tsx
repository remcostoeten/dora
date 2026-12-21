import { useState } from 'react'
import { Check, PlugZap, Sparkles } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { OptionRow } from '@studio/shared/ui/option-row'
import { cn } from '@studio/shared/utils/cn'
import type { MockProviderConfig, MockProviderProject } from './mock-provider-data'
import { ProviderCard } from './provider-connect-layout'
import type { ProviderFlowProps } from './types'

type Props = ProviderFlowProps & {
	config: MockProviderConfig
}

const ACCENT_DOT: Record<MockProviderConfig['accent'], string> = {
	emerald: 'bg-emerald-500',
	sky: 'bg-sky-500',
	violet: 'bg-violet-500',
	amber: 'bg-amber-500',
	pink: 'bg-pink-500',
	orange: 'bg-orange-500'
}

export function MockProviderConnectFlow({ config, onComplete }: Props) {
	const [isConnected, setIsConnected] = useState(false)
	const [selected, setSelected] = useState<MockProviderProject | null>(null)

	function handleCreate() {
		if (!selected) return
		void onComplete(config.buildConnection(selected))
	}

	return (
		<ProviderCard
			title={config.label}
			description={config.blurb}
			action={
				<span className='inline-flex shrink-0 items-center gap-1.5 border border-border/60 bg-background/45 px-2 py-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground'>
					<Sparkles className='h-3 w-3' />
					Demo
				</span>
			}
		>
			{!isConnected ? (
				<Button type='button' onClick={() => setIsConnected(true)} className='w-full gap-2'>
					<PlugZap className='h-3.5 w-3.5' />
					{config.connectLabel}
				</Button>
			) : (
				<div className='space-y-4'>
					<p className='flex items-center gap-1.5 text-xs text-subtle-foreground'>
						<Check className='h-3.5 w-3.5 shrink-0 text-success-text' />
						Connected. Pick a {config.itemNoun} to preview.
					</p>

					<div className='max-h-44 space-y-2 overflow-y-auto pr-1'>
						{config.projects.map((project) => (
							<OptionRow
								key={`${project.id}:${project.name}`}
								leading={
									<span
										className={cn(
											'h-2 w-2 shrink-0 rounded-full',
											ACCENT_DOT[config.accent]
										)}
									/>
								}
								label={project.name}
								description={
									project.detail
										? `${project.region} · ${project.detail}`
										: project.region
								}
								selected={selected === project}
								accent={config.accent}
								onClick={() => setSelected(project)}
							/>
						))}
					</div>

					<Button
						type='button'
						onClick={handleCreate}
						disabled={!selected}
						className='self-start gap-2'
					>
						<PlugZap className='h-3.5 w-3.5' />
						Preview {config.label} {config.itemNoun}
					</Button>
				</div>
			)}
		</ProviderCard>
	)
}
