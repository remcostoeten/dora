import {
	dataFileSourceStatusLabel,
	isActiveDataFileSource
} from '@studio/features/connections/types/data-file-source'
import type { DataFileSourceEntry } from '@studio/features/connections/types/data-file-source'
import { describe, expect, it } from 'vitest'

describe('data-file source status helpers', function () {
	it('labels active, missing, and failed statuses', function () {
		expect(dataFileSourceStatusLabel('active')).toBe('Active')
		expect(dataFileSourceStatusLabel('missing')).toBe('Missing')
		expect(dataFileSourceStatusLabel('failed')).toBe('Failed')
	})

	it('detects when at least one source is active', function () {
		const entries: DataFileSourceEntry[] = [
			{
				path: '/tmp/a.csv',
				viewName: 'a',
				fileType: 'CSV',
				status: 'active',
				error: null
			},
			{
				path: '/tmp/b.csv',
				viewName: 'b',
				fileType: 'CSV',
				status: 'missing',
				error: 'File not found'
			}
		]

		expect(isActiveDataFileSource(entries[0])).toBe(true)
		expect(isActiveDataFileSource(entries[1])).toBe(false)
	})
})
