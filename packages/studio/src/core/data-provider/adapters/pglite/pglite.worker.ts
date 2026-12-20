import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'

// The page only hears about worker errors, not rejections, and would wait forever on a failed start.
self.addEventListener('unhandledrejection', (event) => {
	reportError(event.reason)
})

void worker({
	init(options) {
		return PGlite.create(options)
	}
})
