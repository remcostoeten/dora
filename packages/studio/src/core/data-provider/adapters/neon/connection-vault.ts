import type { ConnectionInfo } from '@studio/lib/bindings'

const DATABASE_NAME = 'dora-connections'
const KEYS = 'keys'
const CONNECTIONS = 'connections'
const KEY_ID = 'connections'
const CIPHER = 'AES-GCM'
const IV_BYTES = 12

type SealedConnection = {
	id: string
	iv: Uint8Array<ArrayBuffer>
	data: ArrayBuffer
}

export type ConnectionVault = {
	load(): Promise<ConnectionInfo[]>
	save(info: ConnectionInfo): Promise<void>
	remove(connectionId: string): Promise<void>
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

function committed(transaction: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve()
		transaction.onabort = () => reject(transaction.error)
	})
}

function openDatabase(): Promise<IDBDatabase> {
	const request = indexedDB.open(DATABASE_NAME, 1)
	request.onupgradeneeded = () => {
		request.result.createObjectStore(KEYS)
		request.result.createObjectStore(CONNECTIONS, { keyPath: 'id' })
	}
	return settled(request)
}

/**
 * @name createConnectionKey
 * @description Creates the key that seals saved connections. It cannot be exported, so scripts can use it on this site but never read or copy it.
 * @example
 * const key = await createConnectionKey()
 */
export function createConnectionKey(): Promise<CryptoKey> {
	return crypto.subtle.generateKey({ name: CIPHER, length: 256 }, false, ['encrypt', 'decrypt'])
}

/**
 * @name sealConnection
 * @description Encrypts a whole connection, name and URL included, and ties the result to its id.
 * @example
 * const sealed = await sealConnection(key, info)
 */
export async function sealConnection(
	key: CryptoKey,
	info: ConnectionInfo
): Promise<SealedConnection> {
	const encoder = new TextEncoder()
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
	const data = await crypto.subtle.encrypt(
		{ name: CIPHER, iv, additionalData: encoder.encode(info.id) },
		key,
		encoder.encode(JSON.stringify(info))
	)
	return { id: info.id, iv, data }
}

/**
 * @name unsealConnection
 * @description Decrypts a saved connection. Throws when the key is another one or the record was changed.
 * @example
 * const info = await unsealConnection(key, sealed)
 */
export async function unsealConnection(
	key: CryptoKey,
	{ id, iv, data }: SealedConnection
): Promise<ConnectionInfo> {
	const text = await crypto.subtle.decrypt(
		{ name: CIPHER, iv, additionalData: new TextEncoder().encode(id) },
		key,
		data
	)
	return JSON.parse(new TextDecoder().decode(text))
}

async function readKey(db: IDBDatabase): Promise<CryptoKey | undefined> {
	return settled(db.transaction(KEYS).objectStore(KEYS).get(KEY_ID))
}

async function ensureKey(db: IDBDatabase): Promise<CryptoKey> {
	const existing = await readKey(db)
	if (existing) return existing
	const created = await createConnectionKey()
	const transaction = db.transaction(KEYS, 'readwrite')
	const done = committed(transaction)
	const store = transaction.objectStore(KEYS)
	const fromOtherTab: CryptoKey | undefined = await settled(store.get(KEY_ID))
	if (!fromOtherTab) store.put(created, KEY_ID)
	await done
	return fromOtherTab ?? created
}

/**
 * @name createConnectionVault
 * @description Keeps connections encrypted in this browser's IndexedDB, so they survive a reload and never leave the browser. Every call rejects when the browser blocks storage.
 * @example
 * const vault = createConnectionVault()
 * await vault.save(info)
 */
export function createConnectionVault(): ConnectionVault {
	let database: Promise<IDBDatabase> | null = null

	async function open(): Promise<IDBDatabase> {
		database ??= openDatabase()
		try {
			return await database
		} catch (error) {
			database = null
			throw error
		}
	}

	return {
		load: async () => {
			const db = await open()
			const key = await readKey(db)
			if (!key) return []
			const sealed: SealedConnection[] = await settled(
				db.transaction(CONNECTIONS).objectStore(CONNECTIONS).getAll()
			)
			const opened = await Promise.allSettled(
				sealed.map((record) => unsealConnection(key, record))
			)
			const infos = opened.flatMap((result) =>
				result.status === 'fulfilled' ? [result.value] : []
			)
			if (infos.length < sealed.length) {
				console.warn('Some saved connections could not be decrypted and were skipped.')
			}
			return infos.sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0))
		},

		save: async (info) => {
			const db = await open()
			const sealed = await sealConnection(await ensureKey(db), info)
			const transaction = db.transaction(CONNECTIONS, 'readwrite')
			const done = committed(transaction)
			transaction.objectStore(CONNECTIONS).put(sealed)
			await done
		},

		remove: async (connectionId) => {
			const db = await open()
			const transaction = db.transaction(CONNECTIONS, 'readwrite')
			const done = committed(transaction)
			transaction.objectStore(CONNECTIONS).delete(connectionId)
			await done
		}
	}
}
