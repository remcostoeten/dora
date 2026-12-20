import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	peekAdapter,
	resetResolvedAdapterForTests,
	resolveAdapter
} from '@studio/core/data-provider/resolve-adapter'

describe('resolveAdapter', function () {
	afterEach(function () {
		resetResolvedAdapterForTests()
		vi.unstubAllGlobals()
		delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
	})

	it('throws a clear error outside Tauri when the build excludes the browser demo', async function () {
		vi.stubGlobal('__DORA_INCLUDE_DEMO__', false)

		await expect(resolveAdapter()).rejects.toThrow(
			'Browser demo adapter is not included in packaged desktop builds.'
		)
		expect(peekAdapter()).toBeNull()
	})

	it('resolves the Tauri adapter in a desktop build when Tauri is present', async function () {
		vi.stubGlobal('__DORA_INCLUDE_DEMO__', false)
		;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}

		const adapter = await resolveAdapter()
		expect(adapter).toBeTruthy()
		expect(peekAdapter()).toBe(adapter)
	})
})
