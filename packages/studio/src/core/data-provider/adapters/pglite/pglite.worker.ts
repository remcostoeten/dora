import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'

void worker({
	init(options) {
		return PGlite.create(options)
	}
})
