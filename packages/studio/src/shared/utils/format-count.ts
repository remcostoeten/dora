/**
 * @name formatCount
 * @description Count with a singular or plural noun.
 * @example formatCount(3, 'table') // '3 tables'
 */
export function formatCount(count: number, noun: string) {
	return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`
}
