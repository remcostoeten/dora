import { useEffect, useRef } from 'react'
import { Check } from 'lucide-react'

type Props = {
	checked: boolean
	indeterminate?: boolean
	label?: string
	onChange: (checked: boolean) => void
}

export function DiffCheckbox({ checked, indeterminate = false, label, onChange }: Props) {
	const ref = useRef<HTMLInputElement>(null)

	useEffect(() => {
		if (ref.current) ref.current.indeterminate = indeterminate
	}, [indeterminate])

	return (
		<span className='sd-ck' title={label}>
			<input
				ref={ref}
				type='checkbox'
				checked={checked}
				aria-label={label}
				onChange={(event) => onChange(event.target.checked)}
			/>
			<span className='sd-ck-box'>
				<Check className='sd-ck-tick' strokeWidth={3.5} />
				<span className='sd-ck-mid' />
			</span>
		</span>
	)
}
