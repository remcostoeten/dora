import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { OnboardingTour } from '@studio/features/onboarding/onboarding-tour'
import { isTourCompleted } from '@studio/features/onboarding/launch-state'

function renderTour() {
	return render(
		<>
			<button type='button'>Behind the tour</button>
			<OnboardingTour />
		</>
	)
}

describe('OnboardingTour', () => {
	beforeEach(() => localStorage.clear())

	it('keeps Tab inside the tour', async () => {
		const user = userEvent.setup()
		renderTour()
		const dialog = await screen.findByRole('dialog')
		expect(screen.getByRole('button', { name: 'Next' })).toBe(document.activeElement)

		for (let press = 0; press < 10; press += 1) {
			await user.tab()
			expect(dialog.contains(document.activeElement)).toBe(true)
		}
		await user.tab({ shift: true })
		expect(dialog.contains(document.activeElement)).toBe(true)
		expect(screen.queryByRole('button', { name: 'Behind the tour' })).toBeNull()
	})

	it('closes on Escape and gives the page back', async () => {
		const user = userEvent.setup()
		renderTour()
		await screen.findByRole('dialog')
		await user.keyboard('{Escape}')
		expect(await screen.findByRole('button', { name: 'Behind the tour' })).toBeTruthy()
		expect(isTourCompleted()).toBe(true)
	})
})
