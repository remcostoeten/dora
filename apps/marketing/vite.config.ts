import { defineConfig, type Plugin } from 'vite'
import vinext from 'vinext'
import { cloudflare } from '@cloudflare/vite-plugin'
import mdx from 'fumadocs-mdx/vite'
import { kvDataAdapter } from '@vinext/cloudflare/cache/kv-data-adapter'
import { staticAssetsAdapter } from '@vinext/cloudflare/cache/static-assets-adapter'
import * as mdxConfig from './source.config'

// vinext folds `typeof window` to "object" in all client code, which crashes PGlite in its worker.
function keepWindowCheckInWorkers(): Plugin {
    return {
        name: 'dora:keep-window-check-in-workers',
        enforce: 'pre',
        transform(code) {
            if (!/\btypeof window\b/.test(code)) return null
            return {
                code: code.replace(
                    /\btypeof window\b/g,
                    'typeof globalThis.window'
                ),
                map: null
            }
        }
    }
}

export default defineConfig({
    build: { sourcemap: false },
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    worker: { plugins: () => [keepWindowCheckInWorkers()] },
    plugins: [
        mdx(mdxConfig),
        vinext({
            prerender: true,
            cache: {
                cdn: staticAssetsAdapter(),
                data: kvDataAdapter()
            }
        }),
        cloudflare({
            viteEnvironment: {
                name: 'rsc',
                childEnvironments: ['ssr']
            }
        })
    ]
})
