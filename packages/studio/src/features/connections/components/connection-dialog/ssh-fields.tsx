import { useDialog, useDialogStore } from './store-context'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue
} from '@studio/shared/ui/select'
import { commands } from '@studio/lib/bindings'
import { toast } from '@studio/shared/ui/notifier'
import type { SshAuthMethod } from '../../types'
import { BrowseButton } from './browse-button'
import { FIELD_CLASS, LABEL_CLASS, TextField, fieldId } from './fields'
import { HOST_PORT_CLASS, PAIR_CLASS } from './server-form'

export const SSH_BODY_ID = 'cd-ssh-body'

export function SshFields() {
	const store = useDialogStore()
	const auth = useDialog((state) => state.form.sshAuth)

	async function browseKey() {
		try {
			const result = await commands.openFile('Select SSH Private Key')
			if (result.status === 'ok' && result.data)
				store.getState().setField('sshKeyPath', result.data)
		} catch (error) {
			toast.error('Failed to open file picker', {
				description: error instanceof Error ? error.message : String(error)
			})
		}
	}

	return (
		<div id={SSH_BODY_ID} className='grid min-w-0 gap-(--cd-gap) pb-[18px]'>
			<div className={HOST_PORT_CLASS}>
				<TextField name='sshHost' label='SSH host' mono placeholder='bastion.example.com' />
				<TextField
					name='sshPort'
					label='SSH port'
					mono
					inputMode='numeric'
					placeholder='22'
				/>
			</div>
			<div className={PAIR_CLASS}>
				<TextField name='sshUser' label='SSH username' mono placeholder='deploy' />
				<div className='min-w-0'>
					<label htmlFor={fieldId('sshAuth')} className={LABEL_CLASS}>
						Authentication
					</label>
					<Select
						value={auth}
						onValueChange={(value: SshAuthMethod) =>
							store.getState().setField('sshAuth', value)
						}
					>
						<SelectTrigger id={fieldId('sshAuth')} className={FIELD_CLASS}>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value='keyfile'>Private key</SelectItem>
							<SelectItem value='password'>Password</SelectItem>
						</SelectContent>
					</Select>
				</div>
			</div>
			{auth === 'keyfile' ? (
				<TextField
					name='sshKeyPath'
					label='Private key path'
					mono
					placeholder='~/.ssh/id_ed25519'
					suffix={
						<BrowseButton
							label='Browse for private key'
							onClick={() => void browseKey()}
						/>
					}
				/>
			) : (
				<TextField name='sshPassword' label='SSH password' mono secret />
			)}
			<TextField
				name='sshFingerprint'
				label='Host key fingerprint'
				mono
				optional
				placeholder='SHA256:…'
				help='Leave empty to trust the key on first connect. Dora pins it after that.'
			/>
		</div>
	)
}
