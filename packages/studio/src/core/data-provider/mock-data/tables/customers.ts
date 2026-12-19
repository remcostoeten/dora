const FIRST_NAMES = [
	'Emma',
	'Liam',
	'Olivia',
	'Noah',
	'Ava',
	'Elijah',
	'Sophia',
	'James',
	'Isabella',
	'Oliver',
	'Mia',
	'Benjamin',
	'Charlotte',
	'Lucas',
	'Amelia',
	'Mason',
	'Harper',
	'Ethan',
	'Evelyn',
	'Alexander'
]
const LAST_NAMES = [
	'Smith',
	'Johnson',
	'Williams',
	'Brown',
	'Jones',
	'Garcia',
	'Miller',
	'Davis',
	'Rodriguez',
	'Martinez',
	'Hernandez',
	'Lopez',
	'Gonzalez',
	'Wilson',
	'Anderson',
	'Thomas',
	'Taylor',
	'Moore',
	'Jackson',
	'Martin'
]
const LOCATIONS: Array<[city: string, country: string]> = [
	['New York', 'USA'],
	['Chicago', 'USA'],
	['Austin', 'USA'],
	['Toronto', 'Canada'],
	['Vancouver', 'Canada'],
	['London', 'UK'],
	['Manchester', 'UK'],
	['Berlin', 'Germany'],
	['Munich', 'Germany'],
	['Paris', 'France'],
	['Lyon', 'France'],
	['Sydney', 'Australia'],
	['Melbourne', 'Australia'],
	['Amsterdam', 'Netherlands'],
	['Rotterdam', 'Netherlands'],
	['Stockholm', 'Sweden'],
	['Oslo', 'Norway'],
	['Copenhagen', 'Denmark']
]

function randomFrom<T>(arr: T[]): T {
	return arr[Math.floor(Math.random() * arr.length)]
}

function randomDate(daysAgo: number): string {
	const date = new Date(Date.now() - Math.random() * daysAgo * 86400000)
	return date.toISOString()
}

function generateCustomers(count: number): Record<string, unknown>[] {
	const customers: Record<string, unknown>[] = []

	for (let i = 1; i <= count; i++) {
		const firstName = FIRST_NAMES[(i - 1) % FIRST_NAMES.length]
		const lastName = LAST_NAMES[(i * 7) % LAST_NAMES.length]
		const [city, country] = randomFrom(LOCATIONS)

		customers.push({
			id: i,
			name: firstName + ' ' + lastName,
			email: `${firstName}.${lastName}${i}@example.com`.toLowerCase(),
			phone:
				'+1-' +
				Math.floor(100 + Math.random() * 900) +
				'-' +
				Math.floor(100 + Math.random() * 900) +
				'-' +
				Math.floor(1000 + Math.random() * 9000),
			city,
			country,
			created_at: randomDate(365)
		})
	}

	return customers
}

export const CUSTOMERS = generateCustomers(50)
