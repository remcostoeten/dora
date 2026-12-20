import { useReactFlow, useStoreApi } from '@xyflow/react'
import { Maximize, Minus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useReducedMotionPreference } from '@studio/shared/hooks/use-reduced-motion'

export type EdgeStyle = 'flow' | 'dashed' | 'solid'

type Props = {
	edgeStyle: EdgeStyle
	onCycleEdgeStyle: () => void
	editMode: boolean
	onResetLayout: () => void
	onFit: () => void
}

const ZOOM_SETTLE_MS = 120

function toPercent(zoom: number) {
	return Math.round(zoom * 100)
}

function useSettledZoomPercent() {
	const store = useStoreApi()
	const [percent, setPercent] = useState(() => toPercent(store.getState().transform[2]))

	useEffect(() => {
		let timer: number | undefined
		const unsubscribe = store.subscribe((state, previous) => {
			if (state.transform[2] === previous.transform[2]) return
			window.clearTimeout(timer)
			timer = window.setTimeout(
				() => setPercent(toPercent(store.getState().transform[2])),
				ZOOM_SETTLE_MS
			)
		})
		return () => {
			window.clearTimeout(timer)
			unsubscribe()
		}
	}, [store])

	return percent
}

const EDGE_STYLE_LABEL: Record<EdgeStyle, string> = {
	flow: 'Flow',
	dashed: 'Dashed',
	solid: 'Solid'
}

export function SchemaZoombar({
	edgeStyle,
	onCycleEdgeStyle,
	editMode,
	onResetLayout,
	onFit
}: Props) {
	const zoomPercent = useSettledZoomPercent()
	const reactFlow = useReactFlow()
	const reduceMotion = useReducedMotionPreference()
	const zoomDuration = reduceMotion ? 0 : 200

	return (
		<div className='sv-zoombar'>
			<button
				type='button'
				className='sv-ibtn sv-ibtn--sm'
				title='Zoom out (-)'
				aria-label='Zoom out'
				onClick={() => reactFlow.zoomOut({ duration: zoomDuration })}
			>
				<Minus className='h-3.5 w-3.5' />
			</button>
			<button
				type='button'
				className='sv-zoombar__pct'
				title='Reset to 100% (0)'
				onClick={() => reactFlow.zoomTo(1, { duration: zoomDuration })}
			>
				{zoomPercent}%
			</button>
			<button
				type='button'
				className='sv-ibtn sv-ibtn--sm'
				title='Zoom in (+)'
				aria-label='Zoom in'
				onClick={() => reactFlow.zoomIn({ duration: zoomDuration })}
			>
				<Plus className='h-3.5 w-3.5' />
			</button>
			<button
				type='button'
				className='sv-ibtn sv-ibtn--sm'
				title='Fit view (F)'
				aria-label='Fit view'
				onClick={onFit}
			>
				<Maximize className='h-3.5 w-3.5' />
			</button>
			<span className='sv-zoombar__divider' />
			<button
				type='button'
				className='sv-zoombar__pct'
				title='Connector style (L)'
				onClick={onCycleEdgeStyle}
			>
				{EDGE_STYLE_LABEL[edgeStyle]}
			</button>
			<span className='sv-zoombar__divider' />
			{editMode ? (
				<span className='sv-zoombar__mode'>
					<span className='sv-zoombar__mode-label'>
						<b>Arranging</b> · drag tables
					</span>
					<button type='button' className='sv-zoombar__reset' onClick={onResetLayout}>
						Reset layout
					</button>
				</span>
			) : (
				<span className='sv-zoombar__mode'>
					<span className='sv-zoombar__mode-label'>
						<b>Read only</b> · drag to pan
					</span>
				</span>
			)}
		</div>
	)
}
