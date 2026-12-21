import { Upload, FileCode, CheckCircle2, AlertCircle } from 'lucide-react'
import { Spinner } from '@studio/shared/ui/spinner'
import { useState } from 'react'
import { useToast } from '@studio/shared/ui/use-toast'
import { Button } from '@studio/shared/ui/button'
import { chooseSeedFile } from '../api/container-service'
import { useSeedDatabase } from '../api/mutations/use-seed-database'
import type { DockerContainer } from '../types'
import { getContainerConnectionDetails } from '../utilities/container-connection'

type Props = {
	container: DockerContainer
}

type SeedFile = {
	name: string
	sizeBytes: number
}

export function SeedView({ container }: Props) {
	const [file, setFile] = useState<SeedFile | null>(null)
	const [isChoosing, setIsChoosing] = useState(false)
	const { toast } = useToast()

	const seedMutation = useSeedDatabase()

	// Determine connection config (fallbacking to defaults if labels missing)
	const connection = getContainerConnectionDetails(container)

	async function chooseFile() {
		if (isChoosing || seedMutation.isPending) return
		setIsChoosing(true)
		try {
			const chosen = await chooseSeedFile(container.id)
			if (chosen) {
				setFile(chosen)
				seedMutation.reset()
			}
		} catch (error) {
			toast({
				title: 'Could not load SQL file',
				description: error instanceof Error ? error.message : String(error),
				variant: 'destructive'
			})
		} finally {
			setIsChoosing(false)
		}
	}

	function handleDropZoneClick(event: React.MouseEvent<HTMLDivElement>) {
		if ((event.target as HTMLElement).closest('button')) {
			return
		}
		void chooseFile()
	}

	function handleDropZoneKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault()
			void chooseFile()
		}
	}

	function handleSeed() {
		if (!file) return
		if (connection.provider === 'redis' || connection.provider === 'valkey') return

		seedMutation.mutate({
			containerId: container.id,
			connectionConfig: {
				provider: connection.provider,
				user: connection.user,
				password: connection.password,
				database: connection.database
			}
		})
	}

	return (
		<div className='flex-1 flex flex-col p-4 h-full'>
			<div
				role={!file ? 'button' : undefined}
				tabIndex={!file ? 0 : -1}
				aria-label={!file ? 'Choose SQL file' : undefined}
				aria-busy={isChoosing}
				aria-describedby={!file ? 'seed-upload-help' : undefined}
				className={`
                    flex-1 border-2 border-dashed rounded-lg flex flex-col items-center justify-center gap-4 transition-colors
                    ${file ? 'border-primary/50 bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-accent/50'}
                `}
				onClick={!file ? handleDropZoneClick : undefined}
				onKeyDown={!file ? handleDropZoneKeyDown : undefined}
			>
				{!file ? (
					<>
						<div className='p-4 rounded-full bg-accent'>
							<Upload className='h-8 w-8 text-muted-foreground' />
						</div>
						<div className='text-center space-y-1'>
							<h3 className='font-medium'>Choose a SQL file</h3>
							<p id='seed-upload-help' className='text-xs text-muted-foreground'>
								Click or press Enter to browse
							</p>
						</div>
					</>
				) : (
					<>
						<div className='p-4 rounded-full bg-primary/10'>
							<FileCode className='h-8 w-8 text-primary' />
						</div>
						<div className='text-center'>
							<h3 className='font-medium break-all max-w-[250px]'>{file.name}</h3>
							<p className='text-xs text-muted-foreground'>
								{(file.sizeBytes / 1024).toFixed(1)} KB
							</p>
						</div>
						<Button
							variant='ghost'
							size='sm'
							onClick={function (event) {
								event.stopPropagation()
								void chooseFile()
							}}
							disabled={seedMutation.isPending || isChoosing}
						>
							Change File
						</Button>
					</>
				)}
			</div>

			{seedMutation.error && (
				<div
					role='status'
					aria-live='polite'
					className='mt-4 p-3 rounded bg-destructive-soft text-destructive-text text-xs flex items-center gap-2'
				>
					<AlertCircle className='h-4 w-4' />
					<span>{seedMutation.error.message}</span>
				</div>
			)}

			{seedMutation.isSuccess && (
				<div
					role='status'
					aria-live='polite'
					className='mt-4 p-3 rounded bg-success-soft text-success-text text-xs flex items-center gap-2'
				>
					<CheckCircle2 className='h-4 w-4' />
					<span>Seeding completed successfully!</span>
				</div>
			)}

			<div className='mt-4 flex justify-end'>
				<Button
					onClick={handleSeed}
					disabled={!file || seedMutation.isPending}
					className='w-full'
				>
					{seedMutation.isPending && <Spinner className='mr-2 h-4 w-4' />}
					{seedMutation.isPending ? 'Seeding...' : 'Run Seed Script'}
				</Button>
			</div>
		</div>
	)
}
