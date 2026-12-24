import { isNeonHost } from '@studio/core/data-provider/adapters/neon/neon-url'
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { Connection, DatabaseType } from '../../types'
import { PROVIDER_CONFIGS, sanitizeConnectionUrl } from '../../utils/providers'
import {
	buildConnectionStringFromForm,
	connectionToForm,
	fieldsFromUrl,
	formToConnection,
	suggestName,
	tlsParamOf,
	urlFromFields,
	withPoolerParam,
	type NewConnection
} from './connection-mapping'
import { detect, withTlsParam, type Detection, type UrlDetection } from './detect'
import {
	SSH_ERROR_KEYS,
	blankForm,
	isServerEngine,
	type ErrorKey,
	type Errors,
	type FormKey,
	type FormState,
	type ServerEngine,
	type SourceId,
	type SourceKind,
	type TestPhase
} from './model'
import { isIntegration } from './sources'
import { summarizeErrors, validateDetails, type ValidationScope } from './validate'

export type TestOutcome =
	| { kind: 'ok'; engine?: string | null }
	| { kind: 'failed'; message: string }
	| { kind: 'desktop-only' }

export type DialogDeps = {
	onSave: (connection: NewConnection) => void | Promise<void>
	isTauri: () => boolean
	testConnection: (connection: NewConnection, editingId: string | null) => Promise<TestOutcome>
}

export type FocusTarget = ErrorKey | 'omni' | 'test-btn' | 'save-btn' | 'confirm-primary'

export type FocusRequest = { target: FocusTarget; nonce: number }

export type DialogState = {
	original: Connection | null
	source: SourceId
	via: string | null
	query: string
	form: FormState
	name: string
	nameTouched: boolean
	errors: Errors
	alert: string | null
	test: TestPhase
	testStale: boolean
	detailsDirty: boolean
	confirmSave: boolean
	saving: boolean
	sslWhy: string
	railOpen: boolean
	focusRequest: FocusRequest | null
}

export type DialogActions = {
	setQuery: (query: string) => void
	chooseSource: (id: SourceId) => void
	applyDetection: (detection: Detection) => boolean
	applyDatabaseFile: (engine: 'sqlite' | 'duckdb', path: string) => void
	focusSearch: () => void
	setRailOpen: (railOpen: boolean) => void
	setField: <Key extends FormKey>(key: Key, value: FormState[Key]) => void
	setName: (name: string) => void
	setUseString: (useString: boolean) => void
	switchToFlyProxy: () => void
	showAlert: (alert: string) => void
	runTest: () => Promise<boolean>
	advance: () => Promise<void>
	connectNow: () => Promise<void>
	save: () => Promise<void>
	saveAnyway: () => Promise<void>
	testAndSave: () => Promise<void>
	cancelConfirm: () => void
	requestFocus: (target: FocusTarget) => void
}

export type DialogStore = StoreApi<DialogState & DialogActions>

type Params = {
	original: Connection | null
	deps: { current: DialogDeps }
}

const FOCUS_ORDER: readonly ErrorKey[] = [
	'host',
	'port',
	'user',
	'password',
	'database',
	'connStr',
	'path',
	'url',
	'token',
	'sshHost',
	'sshUser',
	'sshKeyPath',
	'sshPassword',
	'name',
	'prov'
]

const FORM_KEYS_BY_MODE: readonly FormKey[] = ['host', 'port', 'connStr', 'password']

const FIRST_SOURCE = 'postgres'

type Draft = Pick<DialogState, 'form' | 'via' | 'sslWhy'>

let focusNonce = 0

function focusRequest(target: FocusTarget): FocusRequest {
	focusNonce += 1
	return { target, nonce: focusNonce }
}

/**
 * @name kindOfSource
 * @description Classifies a source into the form it needs. Saved connections
 * of types that have no editable details (D1, PostHog, data-file sessions)
 * are managed, and only their name can change.
 *
 * @example
 * kindOfSource('postgres', null) // 'server'
 */
export function kindOfSource(source: SourceId, original: Connection | null): SourceKind {
	if (original && (original.type === 'd1' || original.type === 'posthog')) return 'managed'
	if (original?.fileSources && original.fileSources.length > 0) return 'managed'
	if (isServerEngine(source)) return 'server'
	if (source === 'sqlite' || source === 'duckdb') return 'file'
	if (source === 'libsql') return 'libsql'
	return isIntegration(source) ? 'provider' : 'managed'
}

/**
 * @name effectiveName
 * @description The name shown in the name field and saved: what the user typed
 * once they touched the field, the suggestion derived from the details until then.
 *
 * @example
 * const name = effectiveName(store.getState())
 */
export function effectiveName(state: DialogState): string {
	if (state.nameTouched) return state.name
	return suggestName(state.source, state.form, state.via)
}

function firstFieldOf(source: SourceId, useString: boolean): FocusTarget | null {
	if (isServerEngine(source)) return useString ? 'connStr' : 'host'
	if (source === 'sqlite' || source === 'duckdb') return 'path'
	if (source === 'libsql') return 'url'
	return null
}

function firstInvalid(errors: Errors): ErrorKey | null {
	return FOCUS_ORDER.find((key) => errors[key] !== undefined) ?? null
}

function withoutKey(errors: Errors, key: ErrorKey): Errors {
	if (errors[key] === undefined) return errors
	const next = { ...errors }
	delete next[key]
	return next
}

function carriedSsh(form: FormState): Partial<FormState> {
	return {
		sshOn: form.sshOn,
		sshHost: form.sshHost,
		sshPort: form.sshPort,
		sshUser: form.sshUser,
		sshAuth: form.sshAuth,
		sshPassword: form.sshPassword,
		sshKeyPath: form.sshKeyPath,
		sshFingerprint: form.sshFingerprint
	}
}

function formForSwitch(from: SourceId, to: SourceId, form: FormState): FormState {
	if (!isServerEngine(to)) return blankForm()
	if (!isServerEngine(from)) return { ...blankForm(), host: 'localhost' }
	const isOldPort = form.port === String(PROVIDER_CONFIGS[from].defaultPort)
	const carried = { ...form, port: isOldPort ? '' : form.port }
	return carried.useString ? { ...carried, connStr: connectionStringFor(to, carried) } : carried
}

function initialState(original: Connection | null): DialogState {
	const base: DialogState = {
		original,
		source: FIRST_SOURCE,
		via: null,
		query: '',
		form: { ...blankForm(), host: 'localhost' },
		name: '',
		nameTouched: false,
		errors: {},
		alert: null,
		test: { name: 'idle' },
		testStale: false,
		detailsDirty: true,
		confirmSave: false,
		saving: false,
		sslWhy: '',
		railOpen: false,
		focusRequest: focusRequest('omni')
	}
	if (!original) return base
	return {
		...base,
		source: original.type,
		form: connectionToForm(original),
		name: original.name,
		nameTouched: true,
		detailsDirty: false,
		focusRequest: focusRequest(firstFieldOf(original.type, !!original.url) ?? 'name')
	}
}

function schemeOf(engine: DatabaseType): string {
	return PROVIDER_CONFIGS[engine].protocols[0]
}

function withScheme(url: string, scheme: string): string {
	return url.replace(/^[^:]+/, scheme)
}

function savableUrl(found: UrlDetection): string {
	const url = found.typo ? withScheme(found.raw, found.typo.to) : found.raw
	const namesTls = [...new URL(url).searchParams.keys()].some((key) => /ssl|tls/i.test(key))
	const providerRequiresTls = found.ssl && !namesTls && found.engine !== 'mssql'
	return providerRequiresTls ? `${url}${url.includes('?') ? '&' : '?'}sslmode=require` : url
}

/**
 * @name canReplaceDetails
 * @description Whether pasted details fit a saved connection. A saved
 * connection keeps its engine, so only a URL or file of that engine does.
 *
 * @example
 * canReplaceDetails(savedPostgres, detect('mysql://app@db/shop')) // false
 */
export function canReplaceDetails(original: Connection, found: Detection): boolean {
	if (kindOfSource(original.type, original) === 'managed') return false
	if (found.kind !== 'url' && found.kind !== 'partial' && found.kind !== 'file') return false
	return isSameFamily(original.type, found.engine)
}

function libsqlUrlOf(found: UrlDetection): string {
	const [base, query = ''] = withScheme(found.raw, 'libsql').split('?')
	const params = query.split('&').filter((param) => param && !param.startsWith('authToken='))
	return base.replace(/\/$/, '') + (params.length > 0 ? `?${params.join('&')}` : '')
}

function connectionStringFor(source: ServerEngine, form: FormState): string {
	const found = detect(form.connStr)
	if (found?.kind !== 'url') return buildConnectionStringFromForm(source, form)
	if (schemeOf(found.engine) === schemeOf(source)) return form.connStr
	return withScheme(found.raw, schemeOf(source))
}

function withTlsFromForm(source: ServerEngine, form: FormState): FormState {
	if (!form.useString || detect(form.connStr)?.kind !== 'url') return form
	return { ...form, connStr: withTlsParam(form.connStr, tlsParamOf(source, form)) }
}

function localProxyUrl(source: ServerEngine, form: FormState): string {
	if (detect(form.connStr)?.kind !== 'url') return buildConnectionStringFromForm(source, form)
	const url = new URL(sanitizeConnectionUrl(form.connStr))
	url.hostname = 'localhost'
	url.port = '5432'
	for (const key of ['sslmode', 'ssl']) {
		if (url.searchParams.has(key)) url.searchParams.delete(key)
	}
	return url.toString()
}

function isSameFamily(a: DatabaseType, b: DatabaseType): boolean {
	return schemeOf(a) === schemeOf(b)
}

/**
 * @name isTestedOrUnchanged
 * @description Whether saving needs no test first: the details passed one, or
 * nothing about them changed since the connection was saved.
 *
 * @example
 * if (isTestedOrUnchanged(store.getState())) await store.getState().save()
 */
export function isTestedOrUnchanged(state: DialogState): boolean {
	return !state.detailsDirty || (state.test.name === 'success' && !state.testStale)
}

/**
 * @name isBrowserReachable
 * @description Whether the web version can open the drafted connection itself. Only Neon accepts Postgres traffic from a browser.
 * @example
 * const canTest = useDialog(isBrowserReachable)
 */
export function isBrowserReachable({
	source,
	form
}: Pick<DialogState, 'source' | 'form'>): boolean {
	return source === 'postgres' && !form.sshOn && isNeonHost(form.host)
}

/**
 * @name isDesktopOnlyDraft
 * @description Whether the web version must refuse to save the draft, because it could never open that database. Renaming a saved connection is still allowed.
 * @example
 * const isBlocked = !isTauri && isDesktopOnlyDraft(state)
 */
export function isDesktopOnlyDraft(state: DialogState): boolean {
	return !isBrowserReachable(state) && (state.original === null || state.detailsDirty)
}

/**
 * @name createDialogStore
 * @description Creates the state container for one opening of the connection
 * dialog. Components read it through narrow selectors, so typing in one field
 * re-renders that field and nothing else.
 *
 * @example
 * const store = createDialogStore({ original: null, deps })
 * store.getState().chooseSource('postgres')
 */
export function createDialogStore({ original, deps }: Params): DialogStore {
	let runId = 0
	const drafts = new Map<SourceId, Draft>()

	return createStore<DialogState & DialogActions>()((set, get) => {
		function canTest(state: Pick<DialogState, 'source' | 'form'>): boolean {
			return deps.current.isTauri() || isBrowserReachable(state)
		}

		function refuseDesktopOnly(): boolean {
			if (deps.current.isTauri() || !isDesktopOnlyDraft(get())) return false
			set({
				test: { name: 'desktop-only' },
				testStale: false,
				confirmSave: false,
				alert: 'The web version can only open Neon databases. Use the desktop app for this one.'
			})
			return true
		}

		function staleAfterEdit(): Partial<DialogState> {
			const state = get()
			const patch: Partial<DialogState> = { detailsDirty: true }
			if (state.test.name === 'testing') {
				runId += 1
				return { ...patch, test: { name: 'idle' }, testStale: true }
			}
			if (state.test.name === 'success' || state.test.name === 'error') {
				return { ...patch, testStale: true }
			}
			return patch
		}

		function clearErrors(): Partial<DialogState> {
			return { errors: {}, alert: null }
		}

		function untested(): Partial<DialogState> {
			runId += 1
			return {
				query: '',
				railOpen: false,
				test: { name: 'idle' },
				testStale: false,
				detailsDirty: true,
				confirmSave: false,
				...clearErrors()
			}
		}

		function showErrors(errors: Errors, scope: ValidationScope) {
			const first = firstInvalid(errors)
			set({
				errors,
				alert: summarizeErrors(errors, scope),
				confirmSave: false,
				focusRequest: first ? focusRequest(first) : null
			})
		}

		function draft(): NewConnection | null {
			const state = get()
			return formToConnection(state.source, effectiveName(state), state.form, state.original)
		}

		function currentErrors(scope: ValidationScope): Errors {
			const state = get()
			return validateDetails(state.source, state.form, effectiveName(state), scope)
		}

		function syncFromConnectionString(form: FormState) {
			const found = detect(form.connStr)
			if (found?.kind !== 'url' || !isServerEngine(found.engine))
				return { form, switched: null }
			const next = { ...form, ...fieldsFromUrl(found), pooler: found.pooler || form.pooler }
			const state = get()
			const changed =
				!state.original && (found.engine !== state.source || found.provider !== state.via)
			return {
				form: next,
				switched: changed ? { source: found.engine, via: found.provider } : null
			}
		}

		return {
			...initialState(original),

			setQuery: (query) => set({ query }),

			requestFocus: (target) => set({ focusRequest: focusRequest(target) }),

			focusSearch: () => set({ railOpen: true, focusRequest: focusRequest('omni') }),

			setRailOpen: (railOpen) => set({ railOpen }),

			chooseSource: (id) => {
				const state = get()
				const previous = state.source
				if (previous === id) {
					const focus = firstFieldOf(id, state.form.useString)
					set({
						query: '',
						railOpen: false,
						focusRequest: focus ? focusRequest(focus) : null
					})
					return
				}

				const { form, via, sslWhy } = state
				drafts.set(previous, { form, via, sslWhy })
				const draft = drafts.get(id) ?? {
					form: formForSwitch(previous, id, form),
					via: null,
					sslWhy: ''
				}
				const focus = firstFieldOf(id, draft.form.useString)
				set({
					...draft,
					...untested(),
					source: id,
					focusRequest: focus ? focusRequest(focus) : null
				})
			},

			applyDetection: (detection) => {
				const state = get()
				if (state.original && !canReplaceDetails(state.original, detection)) return false
				let source: SourceId
				let form: FormState = blankForm()
				let via: string | null = null
				let sslWhy = ''
				let focus: FocusTarget | null = null

				if (detection.kind === 'file') {
					source = detection.engine
					form.path = detection.path
				} else if (detection.kind === 'url' && detection.engine === 'libsql') {
					source = 'libsql'
					form.url = libsqlUrlOf(detection)
					form.token = detection.token
					via = detection.provider
					if (!detection.token) focus = 'token'
				} else if (
					(detection.kind === 'url' || detection.kind === 'partial') &&
					isServerEngine(detection.engine)
				) {
					source =
						state.original && isServerEngine(state.source)
							? state.source
							: detection.engine
					const { useString } = state.form
					form = { ...blankForm(), ...carriedSsh(state.form), useString }
					if (detection.kind === 'url') {
						form = {
							...form,
							...fieldsFromUrl(detection),
							pooler: detection.pooler && detection.engine === 'postgres',
							connStr: savableUrl(detection)
						}
						via = detection.provider
						sslWhy = detection.sslWhy
						if (!detection.password) focus = useString ? 'connStr' : 'password'
					} else {
						form.port = String(PROVIDER_CONFIGS[detection.engine].defaultPort)
						if (useString) form.connStr = detection.raw
						focus = useString ? 'connStr' : 'host'
					}
				} else {
					return false
				}

				if (source !== state.source) {
					drafts.set(state.source, {
						form: state.form,
						via: state.via,
						sslWhy: state.sslWhy
					})
				}
				const keepsName = state.nameTouched && state.name.trim() !== ''
				set({
					...untested(),
					source,
					form,
					via,
					sslWhy,
					nameTouched: keepsName,
					name: keepsName ? state.name : '',
					focusRequest: focusRequest(focus ?? 'test-btn')
				})
				return true
			},

			applyDatabaseFile: (engine, path) => {
				get().applyDetection({ kind: 'file', engine, path })
			},

			setField: (key, value) => {
				const state = get()
				let form: FormState = { ...state.form, [key]: value }
				const patch: Partial<DialogState> = { ...staleAfterEdit() }
				let errors = withoutKey(state.errors, key)

				if (key === 'sshOn' && value === false) {
					for (const sshKey of SSH_ERROR_KEYS) {
						errors = withoutKey(errors, sshKey)
					}
				}

				if (key === 'connStr') {
					const synced = syncFromConnectionString(form)
					form = synced.form
					if (synced.switched) {
						patch.source = synced.switched.source
						patch.via = synced.switched.via
					}
				}

				if (key === 'sslMode' || key === 'trustCertificate') {
					patch.sslWhy = ''
					if (isServerEngine(state.source)) form = withTlsFromForm(state.source, form)
				}

				if (key === 'pooler' && form.useString && detect(form.connStr)?.kind === 'url') {
					form = { ...form, connStr: withPoolerParam(form.connStr, value === true) }
				}

				patch.errors = errors
				if (Object.keys(errors).length === 0) patch.alert = null
				patch.form = form
				set(patch)
			},

			setName: (name) => {
				const state = get()
				set({
					name,
					nameTouched: true,
					errors: withoutKey(state.errors, 'name'),
					alert:
						Object.keys(withoutKey(state.errors, 'name')).length === 0
							? null
							: state.alert
				})
			},

			setUseString: (useString) => {
				const state = get()
				if (!isServerEngine(state.source) || useString === state.form.useString) return
				let form = state.form
				if (useString) {
					form = {
						...form,
						useString,
						connStr: form.host.trim() ? urlFromFields(state.source, form) : ''
					}
				} else {
					const found = detect(form.connStr)
					form = {
						...form,
						useString,
						...(found?.kind === 'url' ? fieldsFromUrl(found) : {})
					}
				}
				let errors = state.errors
				for (const key of FORM_KEYS_BY_MODE) errors = withoutKey(errors, key)
				set({
					form,
					errors,
					alert: Object.keys(errors).length === 0 ? null : state.alert,
					...staleAfterEdit()
				})
			},

			switchToFlyProxy: () => {
				const state = get()
				if (!isServerEngine(state.source)) return
				let form: FormState = {
					...state.form,
					host: 'localhost',
					port: '5432',
					sslMode: 'prefer'
				}
				if (form.useString) form = { ...form, connStr: localProxyUrl(state.source, form) }
				set({
					form,
					via: 'fly proxy',
					sslWhy: '',
					errors: withoutKey(state.errors, 'host'),
					...staleAfterEdit(),
					focusRequest: focusRequest('host')
				})
			},

			showAlert: (alert) => set({ alert }),

			advance: async () => {
				const state = get()
				if (state.saving || state.test.name === 'testing') return
				if (isTestedOrUnchanged(state) || !canTest(state)) await state.save()
				else await state.runTest()
			},

			connectNow: async () => {
				if (refuseDesktopOnly()) return
				const errors = currentErrors('save')
				if (Object.keys(errors).length > 0) showErrors(errors, 'save')
				else await get().saveAnyway()
			},

			runTest: async () => {
				const state = get()
				if (!canTest(state)) {
					set({ test: { name: 'desktop-only' }, testStale: false })
					return false
				}
				const errors = currentErrors('test')
				if (Object.keys(errors).length > 0) {
					showErrors(errors, 'test')
					return false
				}
				const connection = draft()
				if (!connection) return false

				runId += 1
				const id = runId
				set({ test: { name: 'testing' }, testStale: false, ...clearErrors() })
				const startedAt = performance.now()
				const outcome = await deps.current.testConnection(
					connection,
					state.original?.id ?? null
				)
				if (id !== runId) return false

				if (outcome.kind === 'ok') {
					set({
						test: {
							name: 'success',
							ms: Math.round(performance.now() - startedAt),
							engine: outcome.engine ?? null
						}
					})
					return true
				}
				if (outcome.kind === 'desktop-only') {
					set({ test: { name: 'desktop-only' } })
					return false
				}
				set({ test: { name: 'error', message: outcome.message } })
				return false
			},

			save: async () => {
				const state = get()
				if (state.saving || refuseDesktopOnly()) return
				const errors = currentErrors('save')
				if (Object.keys(errors).length > 0) {
					showErrors(errors, 'save')
					return
				}
				if (!isTestedOrUnchanged(state)) {
					set({ confirmSave: true, focusRequest: focusRequest('confirm-primary') })
					return
				}
				await get().saveAnyway()
			},

			saveAnyway: async () => {
				if (refuseDesktopOnly()) return
				const connection = draft()
				if (!connection || get().saving) return
				set({ confirmSave: false, saving: true, focusRequest: focusRequest('save-btn') })
				try {
					await deps.current.onSave(connection)
				} finally {
					set({ saving: false })
				}
			},

			testAndSave: async () => {
				set({ confirmSave: false, focusRequest: focusRequest('test-btn') })
				const passed = await get().runTest()
				if (passed) await get().saveAnyway()
			},

			cancelConfirm: () => set({ confirmSave: false, focusRequest: focusRequest('save-btn') })
		}
	})
}
