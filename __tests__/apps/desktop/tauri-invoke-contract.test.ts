import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function getRepoRoot(): string {
	return path.resolve(__dirname, '../../..')
}

function readRepoFile(relativePath: string): string {
	return readFileSync(path.join(getRepoRoot(), relativePath), 'utf8')
}

function extractInvokeNames(bindingsSource: string): string[] {
	const names = new Set<string>()
	const regex = /TAURI_INVOKE\("([a-z0-9_]+)"/g

	for (const match of bindingsSource.matchAll(regex)) {
		names.add(match[1])
	}

	return Array.from(names).sort()
}

function extractGenerateHandlerNames(libSource: string): string[] {
	const blockMatch = libSource.match(/tauri::generate_handler!\s*\[([\s\S]*?)\]/)
	if (!blockMatch) {
		throw new Error('Could not find tauri::generate_handler![...] in lib.rs')
	}

	const names = new Set<string>()
	const regex = /::([a-zA-Z0-9_]+)\s*(?:,|$)/gm

	for (const match of blockMatch[1].matchAll(regex)) {
		names.add(match[1])
	}

	return Array.from(names).sort()
}

describe('Tauri invoke contract', function () {
	it('keeps every generated invoke registered in Rust generate_handler', function () {
		const bindingsSource = readRepoFile('packages/studio/src/lib/bindings.ts')
		const libSource = readRepoFile('apps/desktop/src-tauri/src/lib.rs')

		const invokeNames = extractInvokeNames(bindingsSource)
		const handlerNames = extractGenerateHandlerNames(libSource)
		const missing = invokeNames.filter(function (name) {
			return !handlerNames.includes(name)
		})

		expect(missing).toEqual([])
	})
})
