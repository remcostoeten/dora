import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

function readSource(relativePath: string): string {
	return fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8')
}

describe('startup bundle lazy boundaries', () => {
	it('keeps SettingsView, Docker services, OnboardingTour, and ChangelogPanel out of static startup imports', () => {
		const viewsHost = readSource('packages/studio/src/pages/workspace/workspace-views-host.tsx')
		expect(viewsHost).not.toMatch(/import\s+\{[^}]*\bSettingsView\b[^}]*\}\s+from/)
		expect(viewsHost).not.toMatch(/from\s+['"]@studio\/features\/docker-manager\//)

		const preloadViews = readSource('packages/studio/src/features/app-sidebar/preload-views.ts')
		expect(preloadViews).not.toMatch(/import\s+\{[^}]*\bprefetchDockerView\b[^}]*\}\s+from/)
		expect(preloadViews).toMatch(
			/import\(['"]@studio\/features\/docker-manager\/api\/queries\/use-containers['"]\)/
		)

		const workspaceShell = readSource('packages/studio/src/pages/workspace/workspace-shell.tsx')
		expect(workspaceShell).not.toMatch(/import\s+\{[^}]*\bOnboardingTour\b[^}]*\}\s+from/)
		expect(workspaceShell).toMatch(
			/import\(['"]@studio\/features\/onboarding\/onboarding-tour['"]\)/
		)

		const bottomToolbar = readSource(
			'packages/studio/src/features/sidebar/components/bottom-toolbar.tsx'
		)
		expect(bottomToolbar).not.toMatch(/import\s+\{[^}]*\bChangelogPanel\b[^}]*\}\s+from/)
		expect(bottomToolbar).not.toMatch(/from\s+['"]\.\.\/changelog-data['"]/)
		expect(bottomToolbar).toMatch(/from\s+['"]\.\.\/current-version['"]/)
		expect(bottomToolbar).toMatch(/import\(['"]\.\/changelog-panel['"]\)/)

		const studioApp = readSource('packages/studio/src/studio-app.tsx')
		expect(studioApp).not.toMatch(/from\s+['"]@studio\/features\/agent-access['"]/)
	})

	it('never statically imports mock-ai.ts anywhere in studio source', () => {
		const files = [
			'packages/studio/src/features/ai-assistant/ai-selection-store.ts',
			'packages/studio/src/features/ai-assistant/use-ai-status.ts',
			'packages/studio/src/features/ai-assistant/use-ai-chat.ts',
			'packages/studio/src/features/ai-assistant/ai-usage-section.tsx',
			'packages/studio/src/features/ai-assistant/ollama-models-section.tsx',
			'packages/studio/src/features/settings/screens/ai-provider-screen.tsx',
			'packages/studio/src/features/sidebar/components/ai-keys-section.tsx',
			'packages/studio/src/features/sql-console/components/ai-cmd-k.tsx'
		]

		for (const file of files) {
			const source = readSource(file)
			expect(source, `${file} should dynamically import mock-ai`).not.toMatch(
				/import\s+[^;]*from\s+['"][^'"]*mock-ai['"]/
			)
		}
	})
})
