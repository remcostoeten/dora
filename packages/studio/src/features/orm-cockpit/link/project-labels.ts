import type { DetectedOrm } from '@studio/features/orm-cockpit/link/detect-orm'

function trimSlashes(path: string): string {
	return path.replace(/\/+$/, '')
}

/**
 * @name shortFolder
 * @description Last two segments of a path, enough to recognise a project.
 *
 * @example
 * shortFolder('/home/me/dev/acme-shop') // 'dev/acme-shop'
 */
export function shortFolder(path: string): string {
	return trimSlashes(path).split('/').slice(-2).join('/') || path
}

/**
 * @name relativePath
 * @description Path inside the linked folder, or its short form when it lives
 * outside of it.
 *
 * @example
 * relativePath('/dev/shop', '/dev/shop/src/schema.ts') // 'src/schema.ts'
 */
export function relativePath(folder: string, path: string): string {
	const base = trimSlashes(folder)
	return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : shortFolder(path)
}

/**
 * @name relativeWorkspace
 * @description Workspace a schema belongs to in a monorepo, or null when it sits
 * at the root of the linked folder.
 *
 * @example
 * relativeWorkspace('/dev/shop', '/dev/shop/apps/api') // 'apps/api'
 */
export function relativeWorkspace(folder: string | null, rootDir: string): string | null {
	if (!folder || trimSlashes(folder) === trimSlashes(rootDir)) return null
	return relativePath(folder, trimSlashes(rootDir))
}

/**
 * @name ormLabel
 * @description Display name of a detected ORM.
 *
 * @example
 * ormLabel('prisma') // 'Prisma'
 */
export function ormLabel(orm: DetectedOrm): string {
	return orm === 'prisma' ? 'Prisma' : 'Drizzle'
}
