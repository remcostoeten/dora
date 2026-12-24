import { useState } from 'react'
import { isNeonHost } from '@studio/core/data-provider/adapters/neon/neon-url'
import { findConnection } from '../../connections/components/connection-dialog/find-connection'
import { runConnectionTest } from '../../connections/components/connection-dialog/run-connection-test'
import { ProviderCard, ProviderTokenForm } from '../_shared/provider-connect-layout'
import type { NewConnection, ProviderFlowProps } from '../_shared/types'
import { useConnectionBuild } from '../_shared/use-connection-build'
import { NEON_URL_FIELD_ID } from './neon-url-field'

const CONSOLE_URL = 'https://console.neon.tech/app/projects'

function readConnection(text: string): NewConnection {
	const found = findConnection(text, 'postgres')
	if (found?.kind !== 'url') {
		throw new Error(
			'That is not a connection string. In the Neon console, open your project, click Connect and copy it.'
		)
	}
	if (!isNeonHost(found.host)) {
		throw new Error(
			'The browser can only connect to Neon. Use the desktop app for other databases.'
		)
	}
	if (!found.password) {
		throw new Error(
			'The password is missing. In the Neon console, show the password before you copy the connection string.'
		)
	}
	return { name: `${found.database || 'neondb'} (Neon)`, type: 'postgres', url: found.raw }
}

async function testedConnection(text: string): Promise<NewConnection> {
	const connection = readConnection(text)
	const outcome = await runConnectionTest(connection, null)
	if (outcome.kind === 'failed') throw new Error(outcome.message)
	if (outcome.kind === 'desktop-only') throw new Error('Testing needs the desktop app.')
	return connection
}

export function NeonBrowserFlow({ onComplete }: ProviderFlowProps) {
	const [url, setUrl] = useState('')
	const [error, setError] = useState<string | null>(null)
	const { isBuilding, build } = useConnectionBuild({
		target: url,
		onComplete,
		onError: setError
	})

	return (
		<ProviderCard
			title='Neon'
			description='Paste your connection string to open your database in the browser.'
			error={error}
		>
			<ProviderTokenForm
				id={NEON_URL_FIELD_ID}
				label='Connection string'
				placeholder='postgresql://...neon.tech/neondb'
				hint='Your browser connects directly to Neon. The connection string stays in this tab and is gone after a reload.'
				providerName='Neon'
				tokensUrl={CONSOLE_URL}
				linkLabel='Open Neon console'
				value={url}
				onChange={(value) => {
					setUrl(value)
					setError(null)
				}}
				onSubmit={() => build(() => testedConnection(url))}
				isSubmitting={isBuilding}
			/>
		</ProviderCard>
	)
}
