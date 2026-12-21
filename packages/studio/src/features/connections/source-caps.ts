import type { Connection } from './types'
import type { DbEngine, SourceMeta } from './source-kinds'
import { describeConnectionSource, type ConnectionSourceInput } from './resolve-source'

export type SourceCaps = {
	canRunSql: boolean
	canInspectSchema: boolean
	canEditRows: boolean
	canImportFile: boolean
	canExportFile: boolean
	canQueryFiles: boolean
	canAttachFiles: boolean
	supportsLocalFile: boolean
	supportsRemoteUrl: boolean
	supportsSshTunnel: boolean
	supportsLiveMonitor: boolean
	canReadBlobs: boolean
	canDump: boolean
	isReadonly: boolean
	/** A batch of rows that fails saves none of them. Mirrors `batches_are_atomic` in the backend. */
	hasAtomicBatches: boolean
}

const ENGINE_CAPS: Record<DbEngine, SourceCaps> = {
	postgres: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: true,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: true,
		supportsLiveMonitor: true,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: true
	},
	cockroach: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: true,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: true,
		supportsLiveMonitor: true,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: true
	},
	mysql: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: true,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: true,
		supportsLiveMonitor: true,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: false
	},
	mariadb: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: true,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: true,
		supportsLiveMonitor: true,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: false
	},
	sqlite: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: true,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: true,
		supportsRemoteUrl: false,
		supportsSshTunnel: false,
		supportsLiveMonitor: true,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: true
	},
	duckdb: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: false,
		canExportFile: true,
		canQueryFiles: true,
		canAttachFiles: true,
		supportsLocalFile: true,
		supportsRemoteUrl: false,
		supportsSshTunnel: false,
		supportsLiveMonitor: false,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: false
	},
	libsql: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: false,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: true,
		supportsRemoteUrl: true,
		supportsSshTunnel: false,
		supportsLiveMonitor: false,
		canReadBlobs: true,
		canDump: true,
		isReadonly: false,
		hasAtomicBatches: true
	},
	d1: {
		// Cloudflare D1: SQLite over the REST API. No local file or SSH; live
		// monitoring is disabled (HTTP polling would be too costly).
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: false,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: false,
		supportsLiveMonitor: false,
		canReadBlobs: false,
		canDump: false,
		isReadonly: false,
		hasAtomicBatches: false
	},
	posthog: {
		// PostHog: HogQL over the Query API. Read-only analytics source — browse
		// and query events/persons/sessions/groups, but never mutate. No local
		// file or SSH; live monitoring is disabled.
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: false,
		canImportFile: false,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: false,
		supportsLiveMonitor: false,
		canReadBlobs: false,
		canDump: false,
		isReadonly: true,
		hasAtomicBatches: false
	},
	mssql: {
		canRunSql: true,
		canInspectSchema: true,
		canEditRows: true,
		canImportFile: false,
		canExportFile: true,
		canQueryFiles: false,
		canAttachFiles: false,
		supportsLocalFile: false,
		supportsRemoteUrl: true,
		supportsSshTunnel: true,
		supportsLiveMonitor: false,
		canReadBlobs: true,
		canDump: false,
		isReadonly: false,
		hasAtomicBatches: false
	}
}

function applyDataFileSessionOverrides(caps: SourceCaps): SourceCaps {
	return {
		...caps,
		canEditRows: false,
		canImportFile: false,
		canAttachFiles: false,
		supportsLiveMonitor: false,
		isReadonly: true
	}
}

export function getEngineCaps(engine: DbEngine): SourceCaps {
	return ENGINE_CAPS[engine]
}

export function listEngines(): DbEngine[] {
	return Object.keys(ENGINE_CAPS) as DbEngine[]
}

export function getSourceCaps(
	connection: ConnectionSourceInput,
	meta: SourceMeta = describeConnectionSource(connection)
): SourceCaps {
	const caps = ENGINE_CAPS[meta.engine]

	if (meta.isDataFileSession) {
		return applyDataFileSessionOverrides(caps)
	}

	return caps
}

export function getSourceCapsForConnection(connection: Connection): SourceCaps {
	return getSourceCaps(connection)
}

export function isReadonlySource(connection: ConnectionSourceInput): boolean {
	return getSourceCaps(connection).isReadonly
}

export function isDataFileSessionConnection(connection: ConnectionSourceInput): boolean {
	return describeConnectionSource(connection).isDataFileSession
}

/** Native on-disk DuckDB file (editable, can import files). Not a readonly data-file session. */
export function isNativeDuckDbFileConnection(connection: ConnectionSourceInput): boolean {
	const caps = getSourceCaps(connection)
	return caps.canAttachFiles && !caps.isReadonly
}
