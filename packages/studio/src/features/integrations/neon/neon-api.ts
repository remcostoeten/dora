import { assertTauriRuntime } from '@studio/core/platform/runtime'
import {
	commands,
	type NeonAccount,
	type NeonBranch,
	type NeonBranchDatabase,
	type NeonOrganization,
	type NeonOrganizationList,
	type NeonProject,
	type NeonProjectList,
	type NeonRole
} from '@studio/lib/bindings'

export type { NeonAccount, NeonBranch, NeonBranchDatabase, NeonOrganization, NeonProject, NeonRole }

export async function isNeonConnected(): Promise<boolean> {
	assertTauriRuntime()
	return commands.neonIsConnected()
}

// Validates a Neon API key via `/auth`, then stores it encrypted on-device.
// Neon's API is token-based (Bearer), so there's no OAuth flow.
export async function saveNeonToken(token: string): Promise<boolean> {
	assertTauriRuntime()
	const result = await commands.neonSaveToken(token)
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

// Lists organizations accessible to the stored key so personal keys can pass
// `org_id` when listing projects.
export async function listNeonOrganizations(): Promise<NeonOrganizationList> {
	assertTauriRuntime()
	const result = await commands.neonListOrganizations()
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

export async function listNeonProjects(orgId: string | null): Promise<NeonProjectList> {
	assertTauriRuntime()
	const result = await commands.neonListProjects(orgId)
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

// Lists every branch of a Neon project (cursor-paginated) so the user can
// connect to a non-primary branch (e.g. a preview branch).
export async function listNeonBranches(projectId: string): Promise<NeonBranch[]> {
	assertTauriRuntime()
	const result = await commands.neonListBranches(projectId)
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

// Lists Postgres databases on a specific branch (not the project's default).
export async function listNeonBranchDatabases(
	projectId: string,
	branchId: string
): Promise<NeonBranchDatabase[]> {
	assertTauriRuntime()
	const result = await commands.neonListBranchDatabases(projectId, branchId)
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

// Lists login-capable Postgres roles on a specific branch.
export async function listNeonBranchRoles(
	projectId: string,
	branchId: string
): Promise<NeonRole[]> {
	assertTauriRuntime()
	const result = await commands.neonListBranchRoles(projectId, branchId)
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

export type CreateNeonConnectionUriParams = {
	projectId: string
	branchId: string
	databaseName: string
	roleName: string
	pooled: boolean
}

// Mints a pooled or direct connection URI (password embedded) for a database
// and role on a branch.
export async function createNeonConnectionUri(
	params: CreateNeonConnectionUriParams
): Promise<string> {
	assertTauriRuntime()
	const result = await commands.neonCreateConnectionUri(
		params.projectId,
		params.branchId,
		params.databaseName,
		params.roleName,
		params.pooled
	)
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}

export async function disconnectNeon(): Promise<void> {
	assertTauriRuntime()
	const result = await commands.neonDisconnect()
	if (result.status === 'error') {
		throw result.error
	}
}

// The Neon account the stored key belongs to — used to show which account the
// connection is authenticated as.
export async function getNeonAccount(): Promise<NeonAccount> {
	assertTauriRuntime()
	const result = await commands.neonAccount()
	if (result.status === 'error') {
		throw result.error
	}
	return result.data
}
