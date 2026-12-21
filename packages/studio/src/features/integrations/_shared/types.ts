import type { NewConnection } from '../../connections/components/connection-dialog/connection-mapping'

export type { NewConnection }

export type ProviderFlowProps = {
	onComplete: (connection: NewConnection) => void | Promise<void>
}
