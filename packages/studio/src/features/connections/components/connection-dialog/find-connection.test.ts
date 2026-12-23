import { describe, expect, it } from 'vitest'
import { findConnection } from './find-connection'

function read(text: string) {
	const found = findConnection(text, 'postgres')
	if (found?.kind !== 'url') return found
	const { engine, host, port, user, password, database } = found
	return [engine, host, port, user, password, database].join(' ')
}

const SHOP = 'postgres db.acme.io 5432 app pw shop'
const SHOP_URL = 'postgres://app:pw@db.acme.io:5432/shop'

describe('findConnection', () => {
	it.each([
		['a bare URL', SHOP_URL],
		['double quotes', `"${SHOP_URL}"`],
		['curly quotes', `\u201c${SHOP_URL}\u201d`],
		['backticks in prose', `Use \`${SHOP_URL}\` for staging.`],
		['a trailing comma', `${SHOP_URL},`],
		['an env line', `DATABASE_URL="${SHOP_URL}"`],
		['an odd variable name', `MY_APP_THING='${SHOP_URL}'`],
		['an inline comment', `DB_URL=${SHOP_URL} # staging`],
		['YAML', `services:\n  api:\n    environment:\n      DB: ${SHOP_URL}`],
		['a compose list', `environment:\n  - PORT=3000\n  - DATABASE_URL=${SHOP_URL}`],
		['a docker flag', `docker run -e PORT=3000 -e DATABASE_URL=${SHOP_URL} app`],
		['JSON', `{ "port": 3000, "db": { "url": "${SHOP_URL}" } }`],
		['escaped JSON', `"{\\"url\\":\\"${SHOP_URL}\\"}"`],
		['code', `const pool = new Pool({ connectionString: '${SHOP_URL}' })`],
		['a psql command', `psql "${SHOP_URL}" -c 'select 1'`],
		['psql flags', 'PGPASSWORD=pw psql -h db.acme.io -p 5432 -U app -d shop'],
		[
			'wrapped psql flags',
			'PGPASSWORD=pw psql \\\n  -h db.acme.io -p 5432 \\\n  -U app -d shop'
		],
		['JDBC', 'jdbc:postgresql://db.acme.io:5432/shop?user=app&password=pw'],
		['SQLAlchemy', 'postgresql+asyncpg://app:pw@db.acme.io:5432/shop'],
		['a short scheme', 'pgsql://app:pw@db.acme.io:5432/shop'],
		['libpq keywords', 'host=db.acme.io port=5432 dbname=shop user=app password=pw'],
		['Npgsql', 'Host=db.acme.io;Port=5432;Database=shop;Username=app;Password=pw'],
		[
			'PG variables',
			'PGHOST=db.acme.io\nPGPORT=5432\nPGUSER=app\nPGPASSWORD=pw\nPGDATABASE=shop'
		],
		[
			'separate variables next to a mail server',
			'SMTP_HOST=mail.io\nSMTP_USER=x\nSMTP_PASSWORD=y\nDB_HOST=db.acme.io\nDB_PORT=5432\nDB_USER=app\nDB_PASS=pw\nDB_NAME=shop'
		],
		[
			'a config object',
			"{\n  host: 'db.acme.io',\n  port: 5432,\n  user: 'app',\n  password: 'pw',\n  database: 'shop',\n}"
		],
		[
			'references to other variables',
			'DB_USER=app\nDB_PASS=pw\nDB_HOST=db.acme.io\nDATABASE_URL=postgres://${DB_USER}:$DB_PASS@${DB_HOST}:${DB_PORT:-5432}/shop'
		]
	])('reads %s', (_, text) => {
		expect(read(text)).toBe(SHOP)
	})

	it.each([
		['mysql://root:pw@127.0.0.1:3307/shop', 'mysql 127.0.0.1 3307 root pw shop'],
		['mysql2://root:pw@db:3306/shop', 'mysql db 3306 root pw shop'],
		['mysql+pymysql://root:pw@db/shop', 'mysql db  root pw shop'],
		['mariadb://root:pw@db:3306/shop', 'mariadb db 3306 root pw shop'],
		['MARIADB_URL=mysql://root:pw@db:3306/shop', 'mariadb db 3306 root pw shop'],
		['root:pw@tcp(db:3306)/shop?parseTime=true', 'mysql db 3306 root pw shop'],
		['Server=db;Port=3306;Database=shop;Uid=root;Pwd=pw;', 'mysql db 3306 root pw shop'],
		[
			'DB_CONNECTION=mysql\nDB_HOST=db\nDB_PORT=3306\nDB_DATABASE=shop\nDB_USERNAME=root\nDB_PASSWORD="p w#1"',
			'mysql db 3306 root p w#1 shop'
		],
		['postgresql://root@db:26257/shop', 'cockroach db 26257 root  shop'],
		['cockroachdb://root:pw@db/shop', 'cockroach db  root pw shop'],
		['sqlserver://sa:pw@db:1433/shop', 'mssql db 1433 sa pw shop'],
		[
			'"Default": "Server=tcp:db,1433;Initial Catalog=shop;User ID=sa;Password=pw;"',
			'mssql db 1433 sa pw shop'
		],
		[
			'jdbc:sqlserver://db:1433;databaseName=shop;user=sa;password=pw',
			'mssql db 1433 sa pw shop'
		],
		[
			'POSTGRES_USER=app\nPOSTGRES_PASSWORD=pw\nPOSTGRES_DB=shop',
			'postgres localhost  app pw shop'
		]
	])('picks the engine of %s', (text, expected) => {
		expect(read(text)).toBe(expected)
	})

	it('prefers the main database URL over the others in an env file', () => {
		const text = [
			'# DATABASE_URL=postgres://old:pw@old.io/old',
			'SUPABASE_URL=https://abc.supabase.co',
			'REDIS_URL=redis://cache.internal:6379',
			'SHADOW_DATABASE_URL=postgres://u:pw@shadow.io/shadow',
			'DIRECT_URL=postgres://u:pw@direct.io/shop',
			'TEST_DATABASE_URL=mysql://u:pw@test.io/test',
			`DATABASE_URL=${SHOP_URL}`
		].join('\n')
		expect(read(text)).toBe(SHOP)
	})

	it('uses a commented URL only when there is no other', () => {
		expect(read(`# DATABASE_URL=${SHOP_URL}\nPORT=3000`)).toBe(SHOP)
	})

	it.each([
		['p#a/s?s', 'postgres://app:p#a/s?s@db.acme.io/shop'],
		['12/a@b', 'postgres://app:12/a@b@db.acme.io/shop'],
		['100%', 'postgres://app:100%@db.acme.io/shop'],
		['p#ss', 'postgres://app:p%23ss@db.acme.io/shop'],
		['', 'postgresql://app:[YOUR-PASSWORD]@db.acme.io/shop'],
		['', 'postgresql://app:<password>@db.acme.io/shop'],
		['', 'postgres://app:********@db.acme.io/shop']
	])('reads the password %j out of %s', (password, text) => {
		expect(findConnection(text, 'postgres')).toMatchObject({
			kind: 'url',
			host: 'db.acme.io',
			user: 'app',
			password,
			database: 'shop'
		})
	})

	it('finds a Turso database and its token in separate variables', () => {
		const text = 'TURSO_DATABASE_URL=libsql://shop-acme.turso.io\nTURSO_AUTH_TOKEN=abc.def'
		expect(findConnection(text, 'postgres')).toMatchObject({
			engine: 'libsql',
			host: 'shop-acme.turso.io',
			token: 'abc.def'
		})
	})

	it('reads SQLite files', () => {
		const file = { kind: 'file', engine: 'sqlite', path: './dev.db' }
		expect(findConnection('PORT=1\nDATABASE_URL="file:./dev.db"', 'postgres')).toEqual(file)
		expect(findConnection('./dev.db', 'postgres')).toEqual(file)
	})

	it('falls back to the current engine when nothing names one', () => {
		const text = 'DB_HOST=db\nDB_USER=root\nDB_NAME=shop'
		expect(findConnection(text, 'mysql')).toMatchObject({ engine: 'mysql' })
		expect(findConnection(text, 'postgres')).toMatchObject({ engine: 'postgres' })
	})

	it('names a database Dora cannot open and ignores everything else', () => {
		expect(findConnection('MONGO_URL=mongodb+srv://u:p@c.mongodb.net/x', 'postgres')).toEqual({
			kind: 'unknown',
			scheme: 'mongodb+srv'
		})
		expect(findConnection('REDIS_URL=redis://x.internal\nPORT=1', 'postgres')).toEqual({
			kind: 'unknown',
			scheme: 'redis'
		})
		for (const text of [
			'',
			'hello there',
			'API_KEY=abc\nSITE_URL=https://abc.supabase.co',
			'SMTP_HOST=mail.io\nSMTP_USER=x\nSMTP_PASSWORD=y',
			'select * from users where name = 1',
			'my-secret-password'
		]) {
			expect(findConnection(text, 'postgres')).toBeNull()
		}
	})
})
