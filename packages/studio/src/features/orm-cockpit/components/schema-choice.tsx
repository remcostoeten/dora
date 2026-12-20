import { FolderGit2 } from 'lucide-react'
import { Button } from '@studio/shared/ui/button'
import type { OrmLink } from '@studio/features/orm-cockpit/link/detect-orm'
import { ormLabel, relativeWorkspace } from '@studio/features/orm-cockpit/link/project-labels'

type Props = {
	folder: string | null
	choices: OrmLink[]
	onChoose: (choice: OrmLink) => void
}

export function SchemaChoice({ folder, choices, onChoose }: Props) {
	const ormCount = new Set(choices.map((choice) => choice.orm)).size
	const onePerOrm = ormCount > 1 && choices.length === ormCount

	return (
		<div className='mx-auto flex max-w-md flex-col gap-3 p-8'>
			<h3 className='text-base font-medium text-foreground'>
				{onePerOrm
					? 'This project has both Drizzle and Prisma'
					: 'This project has more than one schema'}
			</h3>
			<p className='text-sm text-muted-foreground'>
				Pick which schema to compare against the live database.
			</p>
			{choices.map((choice) => {
				const workspace = relativeWorkspace(folder, choice.rootDir)
				const fileCount = choice.schemaFiles.length
				return (
					<Button
						key={`${choice.orm}:${choice.rootDir}`}
						variant='outline'
						className='h-auto justify-start gap-2 py-2'
						onClick={() => onChoose(choice)}
					>
						<FolderGit2 className='h-4 w-4 shrink-0' />
						<span className='flex flex-col items-start'>
							<span>
								{ormLabel(choice.orm)}
								{workspace ? (
									<span className='ml-2 font-mono text-xs text-muted-foreground'>
										{workspace}
									</span>
								) : null}
							</span>
							<span className='text-xs text-muted-foreground'>
								{fileCount} {fileCount === 1 ? 'file' : 'files'}
							</span>
						</span>
					</Button>
				)
			})}
		</div>
	)
}
