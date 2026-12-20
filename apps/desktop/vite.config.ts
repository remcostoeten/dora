import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig, type Plugin } from 'vite'
import { visualizer } from 'rollup-plugin-visualizer'

function excludeBrowserDemoPlugin(): Plugin {
	const virtualId = '\0dora-desktop-no-demo'
	return {
		name: 'dora-exclude-browser-demo',
		enforce: 'pre',
		resolveId(source, importer) {
			if (source === '@electric-sql/pglite' || source.startsWith('@electric-sql/pglite/')) {
				return virtualId
			}
			if (
				importer &&
				importer.replace(/\\/g, '/').endsWith('/core/data-provider/resolve-adapter.ts') &&
				source === './adapters/demo'
			) {
				return virtualId
			}
			return null
		},
		load(id) {
			if (id === virtualId) {
				return `export function createDemoAdapter() { throw new Error('Browser demo adapter is not included in packaged desktop builds.'); }`
			}
			return null
		},
		generateBundle(_options, bundle) {
			for (const [fileName, output] of Object.entries(bundle)) {
				if (/pglite/i.test(fileName)) {
					this.error(`Unexpected PGlite asset in packaged desktop build: ${fileName}`)
				}
				if (output.type === 'chunk') {
					const forbidden = output.moduleIds.find((id) => {
						const normalized = id.replace(/\\/g, '/')
						return (
							normalized.includes('@electric-sql/pglite') ||
							normalized.includes('/core/data-provider/adapters/demo.') ||
							normalized.includes('/core/data-provider/adapters/pglite/') ||
							normalized.includes('/core/data-provider/adapters/mock.')
						)
					})
					if (forbidden) {
						this.error(
							`Unexpected browser demo module in packaged desktop build (${fileName}): ${forbidden}`
						)
					}
				}
			}
		}
	}
}

export default defineConfig(({ command, mode }) => {
	const excludeDemo =
		command === 'build' && (mode === 'desktop' || process.env.DORA_EXCLUDE_DEMO === '1')

	return {
		define: {
			__DORA_INCLUDE_DEMO__: JSON.stringify(!excludeDemo)
		},
		plugins: [
			react(),
			...(excludeDemo ? [excludeBrowserDemoPlugin()] : []),
			visualizer({ open: false, filename: 'stats.html' })
		],
		optimizeDeps: { exclude: ['@electric-sql/pglite'] },
		clearScreen: false,
		server: {
			port: 1420,
			strictPort: true,
			watch: {
				ignored: ['**/src-tauri/**']
			}
		},
		envPrefix: ['VITE_', 'TAURI_'],
		build: {
			outDir: 'dist',
			emptyOutDir: true,
			target: 'esnext',
			minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
			sourcemap: !!process.env.TAURI_DEBUG,
			chunkSizeWarningLimit: 500
		},
		resolve: {
			dedupe: ['react', 'react-dom', 'react-router-dom'],
			alias: {
				'@': path.resolve(__dirname, './src'),
				'@studio': path.resolve(__dirname, '../../packages/studio/src')
			}
		}
	}
})
