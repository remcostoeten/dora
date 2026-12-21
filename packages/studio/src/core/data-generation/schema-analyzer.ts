import { faker } from '@faker-js/faker'

export type ValueGenerator = () => unknown

const NAME_GENERATORS: Record<string, ValueGenerator> = {
	email: () => faker.internet.email(),
	username: () => faker.internet.username(),
	firstname: () => faker.person.firstName(),
	lastname: () => faker.person.lastName(),
	fullname: () => faker.person.fullName(),
	name: () => faker.person.fullName(),
	phone: () => faker.phone.number(),
	phonenumber: () => faker.phone.number(),
	address: () => faker.location.streetAddress(),
	city: () => faker.location.city(),
	zip: () => faker.location.zipCode(),
	zipcode: () => faker.location.zipCode(),
	postalcode: () => faker.location.zipCode(),
	country: () => faker.location.country(),
	company: () => faker.company.name(),
	description: () => faker.lorem.sentences(2),
	bio: () => faker.lorem.sentences(2),
	avatar: () => faker.image.avatar(),
	image: () => faker.image.avatar(),
	photo: () => faker.image.avatar(),
	url: () => faker.internet.url(),
	website: () => faker.internet.url(),
	password: () => faker.internet.password()
}

const UNSUPPORTED_TYPE =
	/array|\[\]|user-defined|blob|bytea|binary|image|geometry|geography|point|polygon|interval|inet|cidr|macaddr|xml|vector|struct|map/

function splitWords(name: string): string[] {
	return name
		.replace(/([a-z\d])([A-Z])/g, '$1_$2')
		.toLowerCase()
		.split(/[^a-z\d]+/)
		.filter(Boolean)
}

function generatePastDate(): string {
	// Without a zone, because MySQL and SQL Server refuse the Z of an ISO date.
	return faker.date.past().toISOString().slice(0, 19)
}

function generateNumber(type: string): ValueGenerator {
	const [, precision, scale] = /\((\d+)\s*(?:,\s*(\d+))?\)/.exec(type) ?? []
	const largest = precision ? 10 ** (Number(precision) - Number(scale ?? 0)) - 1 : 1000
	const max = Math.min(largest, 1000)
	const fractionDigits = precision ? Math.min(Number(scale ?? 0), 2) : 2
	return () => faker.number.float({ min: 0, max, fractionDigits })
}

function generateText(type: string, words: string[]): ValueGenerator {
	const byName = NAME_GENERATORS[words.join('')]
	function generate(): string {
		if (byName) return String(byName())
		if (words.includes('id') || words.includes('uuid')) return faker.string.uuid()
		if (words.includes('email')) return faker.internet.email()
		if (words.includes('name')) return faker.person.fullName()
		if (words.includes('date') || words.includes('at')) return generatePastDate()
		return faker.lorem.word()
	}
	const length = /char[^(]*\((\d+)\)/.exec(type)?.[1]
	return length ? () => generate().slice(0, Number(length)) : generate
}

/**
 * @name createValueGenerator
 * @description Picks a generator that fits the type of a column first and its name second. Returns null when Dora can't make up a value of that type.
 * @example
 * const generate = createValueGenerator('customer_id', 'integer')
 */
export function createValueGenerator(
	columnName: string,
	columnType: string
): ValueGenerator | null {
	const type = columnType.toLowerCase()
	const words = splitWords(columnName)

	if (/uuid|uniqueidentifier/.test(type)) return () => faker.string.uuid()
	if (/^(?:bool|bit$|bit\(1\)|tinyint\(1\))/.test(type)) return () => faker.datatype.boolean()
	if (UNSUPPORTED_TYPE.test(type)) return null
	if (/int|serial/.test(type)) {
		if (words[0] === 'is' || words[0] === 'has') return () => faker.number.int({ max: 1 })
		return () => faker.number.int({ min: 1, max: type.includes('tiny') ? 100 : 1000 })
	}
	if (/decimal|numeric|float|double|real|money|number/.test(type)) return generateNumber(type)
	if (type === 'date') return () => generatePastDate().slice(0, 10)
	if (type === 'year') return () => faker.date.past().getFullYear()
	if (/date|timestamp/.test(type)) return generatePastDate
	if (type.startsWith('time')) return () => generatePastDate().slice(11)
	if (type.includes('json')) return () => JSON.stringify({ note: faker.lorem.word() })
	return generateText(type, words)
}
