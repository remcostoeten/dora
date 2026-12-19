import { existsSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const requiredFiles = [join(root, 'vitest.config.ts'), join(root, '__tests__', 'vitest.setup.ts')]
const missingFiles = requiredFiles.filter((file) => !existsSync(file))

if (missingFiles.length > 0) {
	console.error('Prebuild checks failed: required files are missing.')
	for (const file of missingFiles) {
		console.error(`- Missing: ${file}`)
	}
	process.exit(1)
}

console.log('Prebuild checks passed.')
