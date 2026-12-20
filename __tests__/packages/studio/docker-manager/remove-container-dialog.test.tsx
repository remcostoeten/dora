import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RemoveContainerDialog } from '@studio/features/docker-manager/components/remove-container-dialog'

function dialog(name: string, open: boolean) {
	return (
		<RemoveContainerDialog
			containerNames={[name]}
			open={open}
			onOpenChange={vi.fn()}
			onConfirm={vi.fn()}
			isRemoving={false}
		/>
	)
}

it('does not carry the volume choice over to the next container', () => {
	const { rerender } = render(dialog('a', true))
	fireEvent.click(screen.getByRole('checkbox'))
	expect(screen.getByRole('checkbox')).toBeChecked()

	rerender(dialog('a', false))
	rerender(dialog('b', true))

	expect(screen.getByRole('checkbox')).not.toBeChecked()
})
