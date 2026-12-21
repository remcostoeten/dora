export function filterByQuery<Item>(
	items: Item[],
	query: string,
	fieldsOf: (item: Item) => string[]
) {
	const needle = query.trim().toLowerCase()
	if (!needle) return items
	return items.filter((item) =>
		fieldsOf(item).some((field) => field.toLowerCase().includes(needle))
	)
}
