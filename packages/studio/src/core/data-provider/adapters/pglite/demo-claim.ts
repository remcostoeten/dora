const PATIENCE_MS = 2000

const releases = new Set<() => void>()

/** A page kept for the back button still holds its claims, so it gives them up and starts over when it returns. */
function yieldWhenLeaving() {
	window.addEventListener('pagehide', () => {
		for (const release of releases) release()
	})
	window.addEventListener('pageshow', (event) => {
		if (event.persisted) window.location.reload()
	})
}

/**
 * @name claimDemo
 * @description Makes this tab the only one that opens a stored demo database. Returns a function that gives the claim up, or null when another tab has it.
 * @example
 * const release = await claimDemo('demo-hr-004')
 */
export function claimDemo(connectionId: string): Promise<(() => void) | null> {
	return new Promise((resolve) => {
		navigator.locks
			.request(
				`dora-demo:${connectionId}`,
				{ signal: AbortSignal.timeout(PATIENCE_MS) },
				() =>
					new Promise<void>((finish) => {
						if (releases.size === 0) yieldWhenLeaving()
						releases.add(finish)
						resolve(finish)
					})
			)
			.catch(() => resolve(null))
	})
}
