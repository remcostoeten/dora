import { memo, useMemo } from 'react'
import { Button } from '@studio/shared/ui/button'
import { PROVIDER_CONFIGS } from '../../utils/providers'
import { DATABASE_META } from '../database-icons'
import { keptParams } from './connection-mapping'
import { detect } from './detect'
import { Note, TextField } from './fields'
import { isServerEngine, type ServerEngine } from './model'
import { useDialog, useDialogStore } from './store-context'
import { UrlField } from './url-field'

const FLY_HOST = /fly\.dev|flympg/i

export const PAIR_CLASS = 'grid min-w-0 grid-cols-2 gap-4'

export const HOST_PORT_CLASS = 'grid min-w-0 grid-cols-[minmax(0,1fr)_124px] gap-4'

export const ServerForm = memo(function ServerForm() {
	const useString = useDialog((state) => state.form.useString)
	const source = useDialog((state) => (isServerEngine(state.source) ? state.source : null))
	if (!source) return null

	return (
		<>
			{useString ? <UrlMode source={source} /> : <FieldsMode source={source} />}
			<FlyNote />
			{source === 'mssql' ? (
				<Note tone='info'>
					Signs in with a SQL Server login over an encrypted connection. Windows and
					Microsoft Entra ID sign-in are not supported yet.
				</Note>
			) : null}
		</>
	)
})

type Props = {
	source: ServerEngine
}

function FieldsMode({ source }: Props) {
	const defaults = PROVIDER_CONFIGS[source]
	const kept = useDialog((state) => keptParams(source, state.form).join(', '))

	return (
		<>
			<div className={HOST_PORT_CLASS}>
				<TextField name='host' label='Host' mono placeholder='db.example.com' />
				<TextField
					name='port'
					label='Port'
					mono
					inputMode='numeric'
					placeholder={String(defaults.defaultPort)}
				/>
			</div>
			<div className={PAIR_CLASS}>
				<TextField
					name='database'
					label='Database'
					mono
					placeholder={defaults.defaultDatabase}
				/>
				<TextField name='user' label='Username' mono placeholder={defaults.defaultUser} />
			</div>
			<TextField name='password' label='Password' mono secret />
			{kept ? (
				<p className='break-words text-xs text-muted-foreground'>
					Also saved from the URL: {kept}.
				</p>
			) : null}
		</>
	)
}

function UrlMode({ source }: Props) {
	const { protocols, defaultPort, defaultDatabase } = PROVIDER_CONFIGS[source]

	return (
		<div>
			<UrlField
				name='connStr'
				label='Connection URL'
				placeholder={`${protocols[0]}://user:password@host:${defaultPort}/${defaultDatabase}`}
			/>
			<UrlReading />
		</div>
	)
}

const UrlReading = memo(function UrlReading() {
	const connStr = useDialog((state) => state.form.connStr)
	const hasError = useDialog((state) => state.errors.connStr !== undefined)
	const reading = useMemo(() => {
		if (!connStr.trim()) return null
		const found = detect(connStr)
		if (found?.kind !== 'url') return 'Not a complete connection URL yet.'
		return `${DATABASE_META[found.engine].name} on ${found.host}`
	}, [connStr])

	if (!reading || hasError) return null
	return <p className='mt-1.5 break-words text-xs text-muted-foreground'>{reading}</p>
})

const FlyNote = memo(function FlyNote() {
	const store = useDialogStore()
	const app = useDialog((state) => {
		const raw = state.form.useString ? state.form.connStr : state.form.host
		if (!FLY_HOST.test(raw)) return null
		const host = state.form.useString ? hostOf(raw) : raw
		return host.split('.')[0] || 'your-app'
	})
	if (!app) return null

	return (
		<Note tone='info'>
			Fly.io databases aren&apos;t reachable directly. Run{' '}
			<code className='bg-foreground/[0.07] px-1 font-mono text-xs'>
				fly proxy 5432 -a {app}
			</code>{' '}
			then connect to localhost:5432.
			<br />
			<Button
				type='button'
				variant='outline'
				size='sm'
				className='mt-2 h-7 text-xs'
				onClick={() => store.getState().switchToFlyProxy()}
			>
				Use localhost:5432
			</Button>
		</Note>
	)
})

function hostOf(connStr: string): string {
	const found = detect(connStr)
	return found?.kind === 'url' ? found.host : ''
}
