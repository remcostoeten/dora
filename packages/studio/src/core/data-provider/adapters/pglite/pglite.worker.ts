import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'

const WAL_DIRECTORY = `${PGlite.paths.PGDATA}/pg_wal`

// The page only hears about worker errors, not rejections, and would wait forever on a failed start.
self.addEventListener('unhandledrejection', (event) => {
	reportError(event.reason)
})

function lastWrite({ Module: { FS } }: PGlite): number {
	const names: string[] = FS.readdir(WAL_DIRECTORY)
	return Math.max(...names.map((name) => FS.stat(`${WAL_DIRECTORY}/${name}`).mtime.getTime()))
}

/** PGlite rewrites its files in IndexedDB after every query. Every commit touches the log, so reads can skip that. */
function storeOnlyWrites(database: PGlite) {
	const store = database.syncToFs.bind(database)
	let stored = lastWrite(database)
	database.syncToFs = async () => {
		const written = lastWrite(database)
		if (written === stored) return
		await store()
		stored = written
	}
}

void worker({
	async init(options) {
		const database = await PGlite.create(options)
		if (options.dataDir) storeOnlyWrites(database)
		return database
	}
})
