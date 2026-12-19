import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ReleaseNotes } from './release-notes'

describe('ReleaseNotes', () => {
	it('renders bold, code and links instead of raw markdown', () => {
		const { container } = render(
			<ReleaseNotes
				notes={'## Features\n\n- **Paste a `.env`.** See [docs](https://doradb.app).'}
			/>
		)

		expect(container.textContent).not.toContain('**')
		expect(container.textContent).not.toContain('`')
		expect(container.querySelector('strong')?.textContent).toBe('Paste a .env.')
		expect(container.querySelector('code')?.textContent).toBe('.env')
		expect(screen.getByRole('link', { name: 'docs' }).getAttribute('href')).toBe(
			'https://doradb.app'
		)
	})

	it('keeps text without markdown as is', () => {
		render(<ReleaseNotes notes={'- Faster connection open'} />)

		expect(screen.getByText('Faster connection open')).toBeTruthy()
	})
})
