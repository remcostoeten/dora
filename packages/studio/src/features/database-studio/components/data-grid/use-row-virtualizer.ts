import { useVirtualizer } from '@tanstack/react-virtual'

export const ROW_HEIGHT = 34
const OVERSCAN = 12

type Options = {
	scrollElement: HTMLElement | null
	rowCount: number
	enabled: boolean
}

export function useRowVirtualizer({ scrollElement, rowCount, enabled }: Options) {
	const virtualizer = useVirtualizer({
		count: enabled ? rowCount : 0,
		getScrollElement: function () {
			return scrollElement
		},
		estimateSize: function () {
			return ROW_HEIGHT
		},
		overscan: OVERSCAN,
		enabled
	})

	return {
		virtualizer,
		measureElement: virtualizer.measureElement,
		virtualRows: enabled ? virtualizer.getVirtualItems() : null,
		totalSize: enabled ? virtualizer.getTotalSize() : null
	}
}
