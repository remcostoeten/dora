import type { DatabaseType } from '@studio/features/connections/types'

type TokenKind = 'word' | 'quoted' | 'literal' | 'symbol'

export type SqlToken = {
	kind: TokenKind
	value: string
	depth: number
	isLineStart: boolean
}

type Scan = {
	tokens: SqlToken[]
	type: DatabaseType
	isInsert: boolean
	clauses: Set<number>
	openCases: number
	hasSource: boolean
	awaitsSet: boolean
	canReadFrom: boolean
	awaitsSelect: boolean
	alterAction: number
}

type Step = 'clause' | number | null

function words(list: string): Set<string> {
	return new Set(list.trim().split(/\s+/))
}

const STARTERS = words(`
	SELECT INSERT UPDATE DELETE MERGE REPLACE WITH VALUES TABLE CREATE ALTER DROP TRUNCATE GRANT REVOKE
	CALL EXEC EXECUTE DO BEGIN END COMMIT ROLLBACK SAVEPOINT RELEASE START ABORT VACUUM ANALYZE ANALYSE
	ATTACH DETACH PRAGMA COPY SET RESET SHOW DESCRIBE DESC EXPLAIN RENAME COMMENT USE DECLARE FETCH CLOSE
	PREPARE DEALLOCATE LOCK UNLOCK REINDEX CLUSTER CHECKPOINT DISCARD KILL FLUSH LOAD UNLOAD INSTALL
	OPTIMIZE CACHE UNCACHE MSCK ASSERT REFRESH IMPORT LISTEN NOTIFY UNLISTEN MOVE REASSIGN SECURITY`)
const MYSQL_STARTERS = words(`
	HANDLER HELP PURGE CHANGE STOP SIGNAL RESIGNAL XA SHUTDOWN RESTART BINLOG CLONE CHECK CHECKSUM REPAIR
	UNINSTALL GET`)
const DIALECT_STARTERS: Partial<Record<DatabaseType, Set<string>>> = {
	cockroach: words('BACKUP RESTORE CANCEL PAUSE RESUME'),
	mysql: MYSQL_STARTERS,
	mariadb: MYSQL_STARTERS,
	duckdb: words(
		'FROM PIVOT UNPIVOT PIVOT_WIDER PIVOT_LONGER SUMMARIZE EXPORT FORCE UNINSTALL CHECKPOINT'
	),
	mssql: words(`
		IF WHILE RETURN PRINT RAISERROR THROW WAITFOR GOTO DENY BACKUP RESTORE DBCC BULK ENABLE DISABLE
		OPEN REVERT SAVE RECONFIGURE SHUTDOWN UPDATETEXT WRITETEXT READTEXT ADD SEND RECEIVE BREAK
		CONTINUE SETUSER GET`)
}

const STANDALONE = words(`
	BEGIN COMMIT ROLLBACK ABORT VACUUM ANALYZE ANALYSE CHECKPOINT SHOW DESCRIBE SUMMARIZE REINDEX CLUSTER
	REVERT RETURN RECONFIGURE SHUTDOWN RESTART BREAK CONTINUE THROW END SELECT`)
const STARTS_BEFORE_PAREN = words(`
	SELECT VALUES EXPLAIN COPY ANALYZE ANALYSE VACUUM REINDEX CLUSTER EXEC EXECUTE DESCRIBE DESC SUMMARIZE
	FROM RAISERROR PRINT IF WHILE RETURN KILL WAITFOR DO UPDATE DELETE END`)
const NEVER_STARTS_BEFORE = words('. , = < > ) + - / |')
const NEXT_WORD_OF: Record<string, Set<string>> = {
	COMMENT: words('ON'),
	START: words('TRANSACTION SLAVE REPLICA GROUP_REPLICATION'),
	CHECK: words('TABLE'),
	CACHE: words('TABLE'),
	SECURITY: words('LABEL'),
	ADD: words('SIGNATURE SENSITIVITY COUNTER'),
	FORCE: words('INSTALL CHECKPOINT')
}

const QUERY_STARTS = words('SELECT WITH VALUES TABLE FROM (')
const PLAIN_QUERIES = words('SELECT VALUES TABLE FROM (')
const MAIN_VERBS = words('SELECT INSERT UPDATE DELETE MERGE REPLACE VALUES TABLE FROM (')
const SET_OPERATORS = words('UNION EXCEPT INTERSECT')
const WRITE_EVENTS = words('INSERT UPDATE DELETE TRUNCATE')

const OPERAND_SYMBOLS = words(', = < > + - / % | & ^ ~ . ( : [ {')
const OPERAND_WORDS = words(
	'SELECT WHERE AND OR HAVING WHEN THEN ELSE FROM JOIN INTO AS NOT CASE DISTINCT BY SET ON'
)
const NAME_FOLLOWERS = words(`
	FROM WHERE AND OR IS IN NOT LIKE ILIKE BETWEEN AS ASC DESC GROUP ORDER HAVING LIMIT OFFSET UNION EXCEPT
	INTERSECT RETURNING THEN ELSE WHEN END COLLATE NULLS WINDOW INNER LEFT RIGHT FULL CROSS JOIN NATURAL
	USING SET`)
const NEVER_A_NAME = words('SELECT WITH EXPLAIN')

const OBJECT_KINDS = words(`
	TABLE VIEW INDEX TRIGGER PROCEDURE PROC FUNCTION EVENT POLICY SEQUENCE TYPE DOMAIN SCHEMA DATABASE ROLE
	USER LOGIN EXTENSION PUBLICATION SUBSCRIPTION SERVER RULE MACRO AGGREGATE OPERATOR CAST COLLATION
	LANGUAGE STATISTICS SYNONYM SECRET PACKAGE TABLESPACE`)
const ALTER_TARGET_WORDS = words('INDEX STATISTICS')
const PARTITION_ACTIONS = words('CHECK OPTIMIZE REPAIR ANALYZE TRUNCATE')
const REFERENCE_ACTIONS = words(
	'CASCADE RESTRICT SET NO CURRENT_TIMESTAMP NOW LOCALTIME LOCALTIMESTAMP'
)
const TABLE_STATEMENTS = words(
	'DROP TRUNCATE LOCK OPTIMIZE REPAIR CHECK CHECKSUM RENAME REINDEX DESCRIBE DESC FLUSH'
)

function isMysql(type: DatabaseType): boolean {
	return type === 'mysql' || type === 'mariadb'
}

function closingParen(tokens: SqlToken[], open: number): number {
	const { depth } = tokens[open]
	const close = tokens.findIndex(
		(token, index) =>
			index > open && token.kind === 'symbol' && token.value === ')' && token.depth === depth
	)
	return close === -1 ? tokens.length : close
}

/**
 * @name findObjectKind
 * @description Finds which token names the kind of object a CREATE, ALTER or
 * DROP works on, or -1.
 *
 * @example
 * tokens[findObjectKind(tokens)].value // 'TRIGGER'
 */
export function findObjectKind(tokens: SqlToken[]): number {
	return tokens.findIndex(
		(token, index) =>
			index > 0 && index < 12 && token.kind === 'word' && OBJECT_KINDS.has(token.value)
	)
}

function isOperandWord(tokens: SqlToken[], index: number, clauses: Set<number>): boolean {
	const { kind, value } = tokens[index]
	if (kind !== 'word' || !OPERAND_WORDS.has(value)) return false
	const previous = tokens[index - 1]?.value
	if (previous === '.') return false
	if (value === 'BY')
		return previous === 'ORDER' || previous === 'GROUP' || previous === 'PARTITION'
	if (value === 'SET') return clauses.has(index)
	if (value === 'DISTINCT') return previous === 'SELECT'
	if (value === 'NOT' || value === 'CASE') return previous !== 'AS'
	if (value === 'ON') {
		const isSwitch = previous === '=' || previous === 'TO'
		return (
			!isSwitch &&
			tokens
				.slice(0, index)
				.some((token) => token.kind === 'word' && /^(?:JOIN|MERGE)$/.test(token.value))
		)
	}
	if (value === 'SELECT' && previous === '(') return true
	if (value === 'WHEN' && previous === 'CASE') return true
	return !isOperandPosition(tokens, index, clauses)
}

/**
 * @name isOperandPosition
 * @description Whether the grammar demands a value or name at this token, so a
 * keyword here can only be an identifier. False when that is not proven.
 *
 * @example
 * isOperandPosition(tokens, index) // true for `end` in `WHERE end > 1`
 */
export function isOperandPosition(
	tokens: SqlToken[],
	index: number,
	clauses: Set<number> = new Set()
): boolean {
	const previous = tokens[index - 1]
	if (!previous) return false
	if (previous.kind === 'symbol') return OPERAND_SYMBOLS.has(previous.value)
	return isOperandWord(tokens, index - 1, clauses)
}

function isName({ tokens, clauses, alterAction }: Scan, index: number): boolean {
	const { value, isLineStart } = tokens[index]
	const previous = tokens[index - 1]
	if (previous.value === '.') return true
	const action = previous.value === 'COLUMN' ? index - 2 : index - 1
	const isAlteredColumn =
		tokens[0].value === 'ALTER' &&
		(previous.value === 'ADD'
			? action === alterAction || tokens[action - 1]?.value === ','
			: previous.value === 'COLUMN' &&
				/^(?:ADD|DROP|ALTER|RENAME|MODIFY|CHANGE)$/.test(tokens[action]?.value ?? ''))
	if (isAlteredColumn && (value === 'END' || value === 'SET')) return true
	if (NEVER_A_NAME.has(value) || !isOperandPosition(tokens, index, clauses)) return false
	const next = tokens[index + 1]
	if (!next) return !(isLineStart && STANDALONE.has(value))
	if (next.kind === 'symbol') return true
	if (next.kind !== 'word') return false
	if (next.value === 'ON') return previous.value === 'JOIN'
	return NAME_FOLLOWERS.has(next.value) && !(value === 'DELETE' && next.value === 'FROM')
}

function startsCte(tokens: SqlToken[], index: number): boolean {
	const name = tokens[index + 1]
	const following = tokens[index + 2]
	if (name?.value === 'RECURSIVE' || name?.value === 'XMLNAMESPACES') return true
	if (following?.value === '(') {
		return tokens[closingParen(tokens, index + 2) + 1]?.value === 'AS'
	}
	const body = tokens[index + 3]?.value
	return following?.value === 'AS' && (body === '(' || body === 'NOT' || body === 'MATERIALIZED')
}

function couldStartStatement({ tokens, type }: Scan, index: number): boolean {
	const { kind, value, isLineStart } = tokens[index]
	const previous = tokens[index - 1]
	const next = tokens[index + 1]
	const nextValue = next?.value ?? ''

	if (value === '(') {
		const isCall = !isLineStart && (previous.kind === 'word' || previous.kind === 'quoted')
		return QUERY_STARTS.has(nextValue) && !isCall
	}
	if (kind !== 'word') return false
	if (!STARTERS.has(value) && !DIALECT_STARTERS[type]?.has(value)) return false
	if (!next) return STANDALONE.has(value)
	if (value === 'SELECT') return true
	if (value === 'WITH') return startsCte(tokens, index)
	if (next.kind === 'symbol') {
		if (nextValue === '.' && tokens[index + 2]?.value === '.') return true
		if (nextValue === '(') {
			const isPivotStatement = QUERY_STARTS.has(tokens[index + 2]?.value ?? '')
			return STARTS_BEFORE_PAREN.has(value) || (value.includes('PIVOT') && isPivotStatement)
		}
		return !NEVER_STARTS_BEFORE.has(nextValue)
	}
	if (value in NEXT_WORD_OF) return NEXT_WORD_OF[value].has(nextValue)
	if (value === 'VALUES') return nextValue === 'ROW'
	if (value === 'TABLE') return nextValue !== 'AS'
	if (value === 'DESC') return !NAME_FOLLOWERS.has(nextValue)
	if (value === 'LOCK') return nextValue !== 'IN'
	if (value === 'USE') return !(isMysql(type) && nextValue === 'INDEX')
	if (value === 'FETCH') {
		const count = tokens[index + 2]?.value ?? ''
		const isLimit = nextValue === 'FIRST' || nextValue === 'NEXT'
		return !(isLimit && /^(?:\d+|\(|ROWS?|@.*|\$|\?|:)$/.test(count))
	}
	return true
}

function followsSetOperator({ tokens, clauses }: Scan, index: number): boolean {
	let operator = index - 1
	if (tokens[operator]?.value === 'NAME' && tokens[operator - 1]?.value === 'BY') operator -= 2
	if (tokens[operator]?.value === 'ALL' || tokens[operator]?.value === 'DISTINCT') operator -= 1
	const token = tokens[operator]
	return (
		token?.kind === 'word' &&
		SET_OPERATORS.has(token.value) &&
		!isOperandPosition(tokens, operator, clauses)
	)
}

function readCaseStep(scan: Scan, index: number): Step {
	const { tokens, clauses } = scan
	const { value } = tokens[index]
	if (value === 'CASE' && tokens[index - 1].value !== '.' && tokens[index - 1].value !== 'AS') {
		scan.openCases += 1
		return 'clause'
	}
	if (value === 'END' && scan.openCases > 0 && !isOperandPosition(tokens, index, clauses)) {
		scan.openCases -= 1
		return 'clause'
	}
	return null
}

function readQueryStep(scan: Scan, index: number): Step {
	const { tokens, clauses } = scan
	const { value } = tokens[index]
	const next = tokens[index + 1]?.value

	if (PLAIN_QUERIES.has(value) && followsSetOperator(scan, index)) {
		scan.canReadFrom = value === 'SELECT'
		scan.awaitsSelect = value === 'FROM'
		return 'clause'
	}
	if (value === 'SELECT' && scan.awaitsSelect) {
		scan.awaitsSelect = false
		return 'clause'
	}
	if (value === 'UPDATE') {
		const isNoKey = tokens[index - 1].value === 'KEY' && tokens[index - 2]?.value === 'NO'
		const lock = isNoKey ? index - 3 : index - 1
		const isLock = tokens[lock]?.value === 'FOR' && !isOperandPosition(tokens, lock, clauses)
		if (isLock && (!next || /^(?:OF|NOWAIT|SKIP|WAIT|FOR)$/.test(next))) return 'clause'
	}
	return null
}

function readFromStep(scan: Scan, index: number): Step {
	const { tokens } = scan
	if (tokens[index].value !== 'FROM') return null
	const beforeDistinct = tokens[index - 2]?.value
	if (
		tokens[index - 1].value === 'DISTINCT' &&
		(beforeDistinct === 'IS' || beforeDistinct === 'NOT')
	) {
		return 'clause'
	}
	if (!scan.canReadFrom) return null
	const isCopyTo =
		tokens[0].value === 'COPY' && tokens.slice(0, index).some((token) => token.value === 'TO')
	if (isCopyTo) return null
	scan.canReadFrom = false
	return 'clause'
}

function readInsertStep(scan: Scan, index: number): Step {
	const { tokens, type, clauses } = scan
	const { value } = tokens[index]
	const previous = tokens[index - 1].value

	if (value === 'REPLACE' && index === 2 && previous === 'OR') return 'clause'
	if (!scan.hasSource && !isOperandPosition(tokens, index, clauses)) {
		const isQuery = value === 'WITH' ? startsCte(tokens, index) : QUERY_STARTS.has(value)
		const isColumnList = value === '(' && !QUERY_STARTS.has(tokens[index + 1]?.value ?? '')
		if (value === 'VALUES' || (value === 'SET' && isMysql(type))) {
			scan.hasSource = true
			return 'clause'
		}
		if (isQuery && !isColumnList && (value !== 'FROM' || type === 'duckdb')) return index
		if (type === 'mssql' && (value === 'EXEC' || value === 'EXECUTE')) return index
	}
	return null
}

function readUpsertStep(scan: Scan, index: number): Step {
	const { tokens, clauses } = scan
	const { value } = tokens[index]
	const previous = tokens[index - 1].value
	const next = tokens[index + 1]?.value

	if (value === 'DO' && (next === 'UPDATE' || next === 'NOTHING')) {
		const earlier = tokens.slice(0, index).map((token) => token.value)
		return earlier.lastIndexOf('CONFLICT') > earlier.lastIndexOf('DO') ? 'clause' : null
	}
	if (value === 'UPDATE') {
		if (previous === 'DO' && clauses.has(index - 1) && next === 'SET') {
			scan.awaitsSet = true
			return 'clause'
		}
		const isDuplicateKey =
			previous === 'KEY' &&
			tokens[index - 2]?.value === 'DUPLICATE' &&
			tokens[index - 3]?.value === 'ON'
		if (isDuplicateKey && isMysql(scan.type)) return 'clause'
	}
	return null
}

function readMergeStep(scan: Scan, index: number): Step {
	const { tokens, clauses } = scan
	const { value } = tokens[index]
	const next = tokens[index + 1]?.value ?? ''
	const isBranch =
		tokens[index - 1].value === 'THEN' && !isOperandPosition(tokens, index - 1, clauses)

	if (isBranch) {
		if (value === 'UPDATE' && next === 'SET') {
			scan.awaitsSet = true
			return 'clause'
		}
		if (value === 'INSERT' && /^(?:\(|VALUES|DEFAULT)$/.test(next)) {
			scan.hasSource = false
			return 'clause'
		}
		if (value === 'DELETE' && /^(?:|WHEN|OUTPUT|RETURNING|OPTION)$/.test(next)) return 'clause'
		if (value === 'DO' && next === 'NOTHING') return 'clause'
	}
	if (value === 'VALUES' && !scan.hasSource) {
		scan.hasSource = true
		return 'clause'
	}
	return null
}

function readCreateStep(scan: Scan, index: number): Step {
	const { tokens, type, clauses } = scan
	const { value } = tokens[index]
	const previous = tokens[index - 1].value
	const next = tokens[index + 1]?.value ?? ''
	const kindIndex = findObjectKind(tokens)
	const kind = tokens[kindIndex]?.value

	if (index === kindIndex) return 'clause'
	if ((value === 'REPLACE' || value === 'ALTER') && index === 2 && previous === 'OR') {
		return 'clause'
	}

	if (kind === 'TABLE' || kind === 'VIEW') {
		if (previous === 'AS' && QUERY_STARTS.has(value)) return index
		if (previous === 'ON' && value === 'COMMIT' && /^(?:DROP|DELETE|PRESERVE)$/.test(next)) {
			return 'clause'
		}
		if (previous === 'COMMIT' && clauses.has(index - 1)) {
			if (value === 'DROP' || (value === 'DELETE' && next === 'ROWS')) return 'clause'
		}
	}
	if (kind === 'TRIGGER' || kind === 'EVENT') {
		const hasTarget = tokens
			.slice(0, index)
			.some((token) => token.kind === 'word' && token.value === 'ON')
		const isEvent = /^(?:AFTER|BEFORE|OF|OR)$/.test(previous) && WRITE_EVENTS.has(value)
		if (isEvent && !hasTarget) return 'clause'
		const isRoutineCall = next === 'FUNCTION' || next === 'PROCEDURE'
		if (value === 'EXECUTE' && isRoutineCall && hasTarget && !scan.hasSource) {
			scan.hasSource = true
			return 'clause'
		}
		if (isMysql(type) && previous === 'ROW' && couldStartStatement(scan, index)) return index
		if (isMysql(type) && kind === 'EVENT' && value === 'DO') return index + 1
	}
	if (kind === 'PROCEDURE' && isMysql(type)) {
		const hasParameters = tokens
			.slice(0, index)
			.some((token) => token.kind === 'symbol' && token.value === ')')
		if (hasParameters && couldStartStatement(scan, index)) return index
	}
	if (kind === 'FUNCTION' && value === 'SET') {
		const isBeforeBody = tokens.some(
			(token, position) =>
				position > index &&
				token.kind === 'word' &&
				token.value === 'AS' &&
				tokens[position + 1]?.kind === 'literal'
		)
		if (isBeforeBody) return 'clause'
	}
	if (kind === 'POLICY' && previous === 'FOR' && /^(?:|TO|USING|WITH)$/.test(next)) {
		if (value === 'SELECT' || WRITE_EVENTS.has(value)) return 'clause'
	}
	if (kind === 'PUBLICATION' && value === 'TABLE' && previous === 'FOR') return 'clause'
	return null
}

function findAlterAction(tokens: SqlToken[]): number {
	if (tokens[1]?.value === 'SYSTEM') return 2
	let index = findObjectKind(tokens) + 1
	if (index === 0) return -1
	if (tokens[index]?.value === 'IF' && tokens[index + 1]?.value === 'EXISTS') index += 2
	if (tokens[index]?.value === 'ONLY') index += 1
	index += 1
	while (tokens[index]?.value === '.') index += 2
	if (tokens[index]?.value === '(') index = closingParen(tokens, index) + 1
	return index
}

function isAlterAction(type: DatabaseType, kind: string, action: string, next: string): boolean {
	if (PARTITION_ACTIONS.has(action)) return next === 'PARTITION'
	switch (action) {
		case 'ENABLE':
		case 'DISABLE':
			return true
		case 'SET':
		case 'RESET':
			return !isMysql(type)
		case 'START':
		case 'RESTART':
			return kind === 'SEQUENCE'
		case 'CLUSTER':
			return next === 'ON'
		case 'REFRESH':
			return next === 'PUBLICATION' || next === 'VERSION'
		case 'UPDATE':
			return kind === 'EXTENSION' && (next === '' || next === 'TO')
		case 'ATTACH':
		case 'DETACH':
			return next === 'PARTITION'
		case 'DROP':
		case 'ALTER':
		case 'RENAME':
			if (kind === 'PUBLICATION') return next === 'TABLE'
			return (
				ALTER_TARGET_WORDS.has(next) ||
				!(OBJECT_KINDS.has(next) || /^(?:MATERIALIZED|FOREIGN|SYSTEM)$/.test(next)) ||
				(action === 'DROP' && next === 'FOREIGN' && isMysql(type))
			)
		default:
			return false
	}
}

function readAlterStep(scan: Scan, index: number): Step {
	const { tokens, type, clauses, alterAction } = scan
	const { value } = tokens[index]
	const previous = tokens[index - 1].value
	const next = tokens[index + 1]?.value ?? ''
	const kind = tokens[findObjectKind(tokens)]?.value

	if (tokens[1]?.value === 'DEFAULT' && tokens[2]?.value === 'PRIVILEGES') {
		return value === 'GRANT' || value === 'REVOKE' ? index : null
	}
	const isActionPosition = index === alterAction || previous === ','
	if (isActionPosition && isAlterAction(type, kind ?? '', value, next)) return 'clause'
	if (kind === 'PUBLICATION' && value === 'TABLE' && clauses.has(alterAction)) {
		if (index === alterAction + 1) return 'clause'
	}

	const column = tokens[index - 2]?.value === 'COLUMN' ? index - 3 : index - 2
	if (tokens[column]?.value === 'ALTER' && clauses.has(column)) {
		if (value === 'DROP' && /^(?:NOT|DEFAULT|IDENTITY|EXPRESSION)$/.test(next)) return 'clause'
		const isDefaultRole = next === 'DEFAULT' && tokens[index + 2]?.value === 'ROLE'
		if (
			value === 'SET' &&
			/^(?:NOT|NULL|DEFAULT|DATA|STATISTICS|STORAGE|COMPRESSION|GENERATED|\()$/.test(next)
		) {
			return isDefaultRole ? null : 'clause'
		}
	}
	return null
}

function readReferenceStep({ tokens, type, clauses }: Scan, index: number): Step {
	const { value } = tokens[index]
	const previous = tokens[index - 1].value
	const next = tokens[index + 1]?.value ?? ''
	if ((value === 'DELETE' || value === 'UPDATE') && previous === 'ON') {
		return REFERENCE_ACTIONS.has(next) ? 'clause' : null
	}
	if (value === 'SET') {
		if (previous === 'CHARACTER' && isMysql(type)) return 'clause'
		const isReference = previous === 'DELETE' || previous === 'UPDATE'
		if (isReference && clauses.has(index - 1) && /^(?:NULL|DEFAULT)$/.test(next))
			return 'clause'
	}
	return null
}

function readGrantStep({ tokens }: Scan, index: number): Step {
	const { value } = tokens[index]
	const previous = tokens[index - 1].value
	if (value === 'TABLE' && (previous === 'ON' || (previous === 'CREATE' && index === 2))) {
		return 'clause'
	}
	const hasTarget = tokens
		.slice(0, index)
		.some((token) => token.kind === 'word' && /^(?:ON|TO|FROM)$/.test(token.value))
	const isPrivilege = index === 1 || previous === ',' || previous === 'FOR'
	return !hasTarget && isPrivilege ? 'clause' : null
}

function readOtherStep({ tokens, type }: Scan, index: number): Step {
	const first = tokens[0].value
	const { value } = tokens[index]
	const previous = tokens[index - 1].value

	if (value === 'TABLE') {
		const isDirect =
			index === 1 && (TABLE_STATEMENTS.has(first) || (first === 'ANALYZE' && isMysql(type)))
		const isDropped = first === 'DROP' && index === findObjectKind(tokens)
		const isCommented = first === 'COMMENT' && index === 2 && previous === 'ON'
		const isLoaded = first === 'LOAD' && previous === 'INTO'
		return isDirect || isDropped || isCommented || isLoaded ? 'clause' : null
	}
	if (value === 'SAVEPOINT') {
		const isTarget = previous === 'RELEASE' || previous === 'TO'
		return isTarget && (first === 'RELEASE' || first === 'ROLLBACK') ? 'clause' : null
	}
	if (value === 'PREPARE' && index === 1) {
		return first === 'DEALLOCATE' || first === 'DROP' ? 'clause' : null
	}
	if (value === 'SET' && first === 'SET' && index === 2 && previous === 'CHARACTER') {
		return 'clause'
	}
	if (value === 'INSTALL' || value === 'CHECKPOINT') {
		return first === 'FORCE' && index === 1 ? 'clause' : null
	}
	if (value === 'ANALYZE' && first === 'VACUUM' && !type.match(/sqlite|libsql|d1/)) {
		const options = tokens.slice(1, index)
		return options.every((token) => /^(?:FULL|FREEZE|VERBOSE)$/.test(token.value))
			? 'clause'
			: null
	}
	if (value === 'IF' && first === 'DROP') {
		const isExists = tokens[index + 1]?.value === 'EXISTS' && tokens[index + 2]?.value !== '('
		return isExists ? 'clause' : null
	}
	if (first === 'PREPARE' && previous === 'AS' && MAIN_VERBS.has(value)) return index
	if (first === 'DECLARE' && previous === 'FOR' && type !== 'mssql') {
		const isCursor = tokens.slice(0, index).some((token) => token.value === 'CURSOR')
		return isCursor && (value === 'WITH' || QUERY_STARTS.has(value)) ? index : null
	}
	return null
}

function readStep(scan: Scan, index: number): Step {
	const { tokens, type, clauses } = scan
	const first = tokens[0].value
	const { value } = tokens[index]

	const caseStep = readCaseStep(scan, index)
	if (caseStep !== null) return caseStep

	if (scan.awaitsSet && value === 'SET' && !isOperandPosition(tokens, index, clauses)) {
		scan.awaitsSet = false
		scan.canReadFrom = true
		return 'clause'
	}

	let step: Step = null
	if (scan.isInsert) step = readUpsertStep(scan, index)
	if (step !== null) return step

	if (PLAIN_QUERIES.has(first)) step = readQueryStep(scan, index)
	else if (first === 'WITH') {
		const isMain = MAIN_VERBS.has(value) && tokens[index - 1].value === ')'
		step = isMain && (value !== 'FROM' || type === 'duckdb') ? index : null
	} else if (first === 'INSERT' || first === 'REPLACE') step = readInsertStep(scan, index)
	else if (first === 'UPDATE') {
		step = value === 'REPLACE' && index === 2 && tokens[1].value === 'OR' ? 'clause' : null
	} else if (first === 'MERGE') step = readMergeStep(scan, index)
	else if (first === 'CREATE') {
		step = readCreateStep(scan, index) ?? readReferenceStep(scan, index)
	} else if (first === 'ALTER') {
		const isViewBody =
			tokens[1]?.value === 'VIEW' &&
			tokens[index - 1].value === 'AS' &&
			QUERY_STARTS.has(value)
		step =
			index === findObjectKind(tokens)
				? 'clause'
				: isViewBody
					? index
					: (readAlterStep(scan, index) ?? readReferenceStep(scan, index))
	} else if (first === 'GRANT' || first === 'REVOKE' || first === 'DENY') {
		step = readGrantStep(scan, index)
	} else step = readOtherStep(scan, index)

	return step ?? readFromStep(scan, index)
}

function findExplained(tokens: SqlToken[], type: DatabaseType): number | null {
	let index = 1
	while (index < tokens.length) {
		const { value } = tokens[index]
		const next = tokens[index + 1]?.value
		if (value === 'ANALYZE' || value === 'ANALYSE') index += 1
		else if (value === 'VERBOSE' && !isMysql(type)) index += 1
		else if (value === 'QUERY' && next === 'PLAN') index += 2
		else if (value === 'FORMAT' && next === '=') index += 3
		else if (value === '(' && index === 1 && !QUERY_STARTS.has(next ?? '')) {
			index = closingParen(tokens, index) + 1
		} else return index
	}
	return null
}

function findWrapped(tokens: SqlToken[], type: DatabaseType): number | null {
	const first = tokens[0].value
	const next = tokens[1]?.value ?? ''
	if (tokens[0].kind !== 'word') return null
	if (first === 'EXPLAIN') return findExplained(tokens, type)
	if (first === 'DESCRIBE' || first === 'DESC') {
		if (isMysql(type)) return findExplained(tokens, type)
		return QUERY_STARTS.has(next) ? 1 : null
	}
	if (first === 'SUMMARIZE') return QUERY_STARTS.has(next) ? 1 : null
	if (first === 'SHOW') {
		const isQuery = type === 'duckdb' && QUERY_STARTS.has(next)
		const isObject = type !== 'duckdb' && (next === 'CREATE' || next === 'TABLE')
		return isQuery || isObject ? 1 : null
	}
	return null
}

/**
 * @name hasSecondStatement
 * @description Whether a text without `;` might hold more than one statement.
 * The backend runs statements back to back even without a `;`, so every keyword
 * that could begin one has to be proven part of the first. Unproven counts as a
 * second statement.
 *
 * @example
 * hasSecondStatement(tokens, 'postgres') // true for `DROP INDEX a\nDROP INDEX b`
 */
export function hasSecondStatement(
	tokens: SqlToken[],
	type: DatabaseType,
	isInsert = false
): boolean {
	if (tokens.length === 0) return false
	const wrapped = findWrapped(tokens, type)
	if (wrapped !== null) return hasSecondStatement(tokens.slice(wrapped), type)

	const first = tokens[0].value
	const scan: Scan = {
		tokens,
		type,
		isInsert: isInsert || first === 'INSERT' || first === 'REPLACE',
		clauses: new Set(first === 'SET' ? [0] : []),
		openCases: 0,
		hasSource: first === 'MERGE',
		awaitsSet: first === 'UPDATE' && tokens[1]?.value !== 'STATISTICS',
		canReadFrom: /^(?:SELECT|DELETE|COPY|SHOW)$/.test(first),
		awaitsSelect: first === 'FROM',
		alterAction: first === 'ALTER' ? findAlterAction(tokens) : -1
	}

	for (let index = 1; index < tokens.length; index += 1) {
		const token = tokens[index]
		if (token.depth !== 0 || (token.kind !== 'word' && token.value !== '(')) continue
		const step = readStep(scan, index)
		if (step === 'clause') {
			scan.clauses.add(index)
			continue
		}
		if (step !== null) return hasSecondStatement(tokens.slice(step), type, scan.isInsert)
		if (couldStartStatement(scan, index) && !isName(scan, index)) return true
	}
	return scan.openCases > 0
}
