import type { ReactNode } from 'react'
import { FolderGit2, GitCompareArrows, History, ShieldCheck } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import { CockpitEmptySkeleton } from '@studio/features/orm-cockpit/components/cockpit-empty-skeleton'

type Props = {
	connectionName: string
	onLink: () => void
}

function Code({ children }: { children: ReactNode }) {
	return (
		<code className='rounded bg-muted px-1 py-px font-mono text-[11px] text-foreground/80'>
			{children}
		</code>
	)
}

const FACTS = [
	{
		icon: GitCompareArrows,
		label: 'Compares',
		body: (
			<>
				your <Code>schema.ts</Code> or <Code>schema.prisma</Code> with the live database,
				table by table.
			</>
		)
	},
	{
		icon: ShieldCheck,
		label: 'Read-only',
		body: 'until you run the SQL yourself. It opens in the SQL console first.'
	},
	{
		icon: History,
		label: 'Not a migration tool.',
		body: 'Migration files and history stay with Drizzle Kit or Prisma Migrate.'
	}
]

export function LinkPrompt({ connectionName, onLink }: Props) {
	return (
		<div className='h-full overflow-auto'>
			<div className='mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center px-6 py-12'>
				<CockpitEmptySkeleton />
				<h3 className='mt-7 text-balance text-lg font-semibold text-foreground'>
					Does this database match your code?
				</h3>
				<p className='mt-2 text-pretty text-center text-sm leading-relaxed text-muted-foreground'>
					Link your Drizzle or Prisma project to see where{' '}
					<span className='font-medium text-foreground/80'>{connectionName}</span> differs
					from your schema, with the SQL to reconcile them.
				</p>
				<Button onClick={onLink} className='mt-6 gap-1.5'>
					<FolderGit2 className='h-4 w-4' />
					Link project
				</Button>
				<ul className='mt-8 w-full space-y-3.5 border-t border-border/50 pt-6'>
					{FACTS.map(({ icon: Icon, label, body }) => (
						<li key={label} className='flex items-center gap-3'>
							<span className='flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border/60 bg-muted/40 text-muted-foreground'>
								<Icon className='h-3.5 w-3.5' />
							</span>
							<p className='text-xs leading-relaxed text-muted-foreground'>
								<span className='font-medium text-foreground/90'>{label}</span>{' '}
								{body}
							</p>
						</li>
					))}
				</ul>
			</div>
		</div>
	)
}
