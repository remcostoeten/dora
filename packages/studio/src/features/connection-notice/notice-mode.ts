import {
	isNeonConnectionId,
	neonConnections
} from '@studio/core/data-provider/adapters/neon/connections'
import {
	useDemoState,
	type UnsavedReason
} from '@studio/core/data-provider/adapters/pglite/demo-state'
import { PG_DEMO_CONNECTION_IDS } from '@studio/core/data-provider/demo-connection-ids'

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
			'Your URL and password are saved encrypted in this browser only. Delete the connection to remove them.'
	},
	demo: {
		tag: 'DEMO',
		status: 'Safe demo',
		title: 'Safe to edit',
		source: 'This demo runs real PostgreSQL in your browser.',
		lifetime: 'Try any edit. Your changes stay in this browser until you reset the demo.'
	},
	sample: {
		tag: 'SIMULATED',
		status: 'Sample data',
		title: 'You’re viewing sample data',
		source: 'Dora simulates this connection. There’s no database behind it.',
		lifetime: 'Your edits only affect the sample data.'
	}
}

const UNSAVED_COPY: Record<UnsavedReason, string> = {
	blocked: 'Try any edit. This browser blocks storage, so a reload discards your changes.',
	'other-tab':
		'This demo is also open in another tab, so a reload discards the changes you make here.'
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

/**
 * @name noticeLifetimeOf
 * @description Says how long the connection or its edits last, and warns when the browser blocked saving the user's own connection.
 * @example
 * noticeLifetimeOf('demo-hr-004')
 */
export function noticeLifetimeOf(connectionId: string): string {
	if (neonConnections.get(connectionId)?.isSaved === false) {
		return 'This browser blocks storage, so your URL and password are gone after a reload.'
	}
	const unsaved = useDemoState.getState().unsaved[connectionId]
	if (unsaved) return UNSAVED_COPY[unsaved]
	return NOTICE_COPY[noticeModeOf(connectionId)].lifetime
}
