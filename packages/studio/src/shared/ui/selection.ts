const SELECTED = {
	emerald: 'border-emerald-500/45 bg-emerald-500/10',
	sky: 'border-sky-500/45 bg-sky-500/10',
	violet: 'border-violet-500/45 bg-violet-500/10',
	amber: 'border-amber-500/45 bg-amber-500/10',
	pink: 'border-pink-500/45 bg-pink-500/10',
	orange: 'border-orange-500/45 bg-orange-500/10'
}

const UNSELECTED = 'border-border/60 bg-background/45 hover:border-border hover:bg-card/65'

export type SelectionAccent = keyof typeof SELECTED

export function selectionClass(selected: boolean, accent: SelectionAccent = 'emerald') {
	return selected ? SELECTED[accent] : UNSELECTED
}
