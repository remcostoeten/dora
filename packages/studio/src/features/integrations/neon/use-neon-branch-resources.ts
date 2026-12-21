import { useCallback, useEffect, useRef, useState } from 'react'
import type { NeonBranchDatabase, NeonRole } from '@studio/lib/bindings'
import { formatBackendError } from '@studio/shared/utils/backend-error'
import { listNeonBranchDatabases, listNeonBranchRoles } from './neon-api'

// Fetches databases and roles for a specific Neon branch independently so a
// failure in one surfaces its own error and Retry action without hiding the
// other or allowing connection creation on stale data.
export function useNeonBranchResources(projectId: string | null, branchId: string | null) {
	const [databases, setDatabases] = useState<NeonBranchDatabase[]>([])
	const [isLoadingDatabases, setIsLoadingDatabases] = useState(false)
	const [databasesError, setDatabasesError] = useState<string | null>(null)
	const dbRequestIdRef = useRef(0)

	const [roles, setRoles] = useState<NeonRole[]>([])
	const [isLoadingRoles, setIsLoadingRoles] = useState(false)
	const [rolesError, setRolesError] = useState<string | null>(null)
	const roleRequestIdRef = useRef(0)

	const refreshDatabases = useCallback(
		async function refreshDatabases() {
			if (!projectId || !branchId) return
			const requestId = ++dbRequestIdRef.current
			setIsLoadingDatabases(true)
			setDatabasesError(null)
			try {
				const resolved = await listNeonBranchDatabases(projectId, branchId)
				if (requestId !== dbRequestIdRef.current) return
				setDatabases(resolved)
			} catch (caught) {
				if (requestId !== dbRequestIdRef.current) return
				setDatabases([])
				setDatabasesError(formatBackendError(caught))
			} finally {
				if (requestId === dbRequestIdRef.current) {
					setIsLoadingDatabases(false)
				}
			}
		},
		[projectId, branchId]
	)

	const refreshRoles = useCallback(
		async function refreshRoles() {
			if (!projectId || !branchId) return
			const requestId = ++roleRequestIdRef.current
			setIsLoadingRoles(true)
			setRolesError(null)
			try {
				const resolved = await listNeonBranchRoles(projectId, branchId)
				if (requestId !== roleRequestIdRef.current) return
				setRoles(resolved)
			} catch (caught) {
				if (requestId !== roleRequestIdRef.current) return
				setRoles([])
				setRolesError(formatBackendError(caught))
			} finally {
				if (requestId === roleRequestIdRef.current) {
					setIsLoadingRoles(false)
				}
			}
		},
		[projectId, branchId]
	)

	useEffect(
		function loadBranchDatabases() {
			if (!projectId || !branchId) {
				dbRequestIdRef.current += 1
				setDatabases([])
				setDatabasesError(null)
				setIsLoadingDatabases(false)
				return
			}
			setDatabases([])
			void refreshDatabases()
			return function () {
				dbRequestIdRef.current += 1
			}
		},
		[projectId, branchId, refreshDatabases]
	)

	useEffect(
		function loadBranchRoles() {
			if (!projectId || !branchId) {
				roleRequestIdRef.current += 1
				setRoles([])
				setRolesError(null)
				setIsLoadingRoles(false)
				return
			}
			setRoles([])
			void refreshRoles()
			return function () {
				roleRequestIdRef.current += 1
			}
		},
		[projectId, branchId, refreshRoles]
	)

	return {
		databases,
		isLoadingDatabases,
		databasesError,
		refreshDatabases,
		roles,
		isLoadingRoles,
		rolesError,
		refreshRoles
	}
}
