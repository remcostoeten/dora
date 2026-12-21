export type ParseCSVResult = {
	headers: string[]
	rows: string[][]
	/** The line of the file on which each row starts, counted from 1. */
	lineNumbers: number[]
	error?: string
}

type CsvRecord = { text: string; lineNumber: number }

export function parseCSV(text: string): ParseCSVResult {
	const content = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
	if (!content.trim()) return { headers: [], rows: [], lineNumbers: [], error: 'File is empty' }

	const [header, ...records] = splitRecords(content)
	const delimiter = detectDelimiter(header.text)
	const headers = parseRow(header.text, delimiter)
	const rows: string[][] = []
	const lineNumbers: number[] = []

	for (const { text, lineNumber } of records) {
		if (text.trim() === '') continue
		rows.push(parseRow(text, delimiter))
		lineNumbers.push(lineNumber)
	}

	return { headers, rows, lineNumbers }
}

const DELIMITER_CANDIDATES = [',', ';', '\t']

function detectDelimiter(headerLine: string): string {
	let best = ','
	let bestCount = 0

	for (const candidate of DELIMITER_CANDIDATES) {
		const count = countOutsideQuotes(headerLine, candidate)
		if (count > bestCount) {
			best = candidate
			bestCount = count
		}
	}

	return best
}

function countOutsideQuotes(line: string, delimiter: string): number {
	let count = 0
	let inQuotes = false

	for (let i = 0; i < line.length; i++) {
		const ch = line[i]
		if (ch === '"') {
			inQuotes = !inQuotes
		} else if (ch === delimiter && !inQuotes) {
			count++
		}
	}

	return count
}

function splitRecords(text: string): CsvRecord[] {
	const records: CsvRecord[] = []
	let lineNumber = 1
	let currentLine = 1
	let current = ''
	let inQuotes = false

	for (let i = 0; i < text.length; i++) {
		const ch = text[i]
		const next = text[i + 1]

		if (ch === '"') {
			if (inQuotes && next === '"') {
				// Escaped quote inside quoted field: keep both quotes
				current += '""'
				i++
			} else {
				// Toggle quote state and keep the quote
				inQuotes = !inQuotes
				current += ch
			}
		} else if ((ch === '\n' || (ch === '\r' && next === '\n')) && !inQuotes) {
			if (ch === '\r') i++
			records.push({ text: current, lineNumber })
			currentLine++
			lineNumber = currentLine
			current = ''
		} else {
			if (ch === '\n') currentLine++
			current += ch
		}
	}

	if (current) records.push({ text: current, lineNumber })
	return records
}

function parseRow(line: string, delimiter: string): string[] {
	const fields: string[] = []
	let current = ''
	let inQuotes = false
	let i = 0

	while (i < line.length) {
		const ch = line[i]
		const next = line[i + 1]

		if (ch === '"') {
			if (!inQuotes) {
				// Starting a quoted field
				inQuotes = true
				i++
				continue
			} else {
				// We're inside quotes
				if (next === '"') {
					// Escaped quote: "" becomes "
					current += '"'
					i += 2
					continue
				} else {
					// End of quoted field
					inQuotes = false
					i++
					continue
				}
			}
		}
		if (ch === delimiter && !inQuotes) {
			fields.push(current)
			current = ''
			i++
			continue
		}
		current += ch
		i++
	}

	fields.push(current)
	return fields
}
