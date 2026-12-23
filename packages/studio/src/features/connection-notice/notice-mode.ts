import { isNeonConnectionId } from '@studio/core/data-provider/adapters/neon/connections'
import { PG_DEMO_CONNECTION_IDS } from '@studio/core/data-provider/adapters/pglite/connection-ids'

export type NoticeMode = 'live' | 'demo' | 'sample'

export const NOTICE_MODES: NoticeMode[] = ['live', 'demo', 'sample']

type NoticeCopy = {
	tag: string
	status: string
	title: string
	source: string
	lifetime: string
}

export const NOTICE_COPY: Record<NoticeMode, NoticeCopy> = {
	live: {
		tag: 'LIVE',
		status: 'Live database',
		title: 'Edits change your real database',
		source: 'Your browser connects directly to Neon, with no Dora server in between.',
		lifetime:
			'Your URL and password live only in this tab’s memory. Reloading clears both and disconnects you.'
	},
	demo: {
		tag: 'DEMO',
		status: 'Safe demo',
		title: 'Safe to edit',
		source: 'This demo runs real PostgreSQL in your browser.',
		lifetime: 'Try any edit. Reloading resets the demo and discards your changes.'
	},
	sample: {
		tag: 'SIMULATED',
		status: 'Sample data',
		title: 'You’re viewing sample data',
		source: 'Dora simulates this connection. There’s no database behind it.',
		lifetime: 'Your edits only affect the sample data.'
	}
}

/**
 * @name noticeModeOf
 * @description Tells which kind of database the web version serves a connection from: the user's own, an in-browser demo, or sample data.
 * @example
 * noticeModeOf('demo-hr-004')
 */
export function noticeModeOf(connectionId: string): NoticeMode {
	if (isNeonConnectionId(connectionId)) return 'live'
	return PG_DEMO_CONNECTION_IDS.includes(connectionId) ? 'demo' : 'sample'
}
