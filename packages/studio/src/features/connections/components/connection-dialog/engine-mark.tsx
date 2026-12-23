import type { ReactNode } from 'react'
import type { DatabaseType } from '../../types'

export type MarkedEngine = Extract<
	DatabaseType,
	'postgres' | 'mysql' | 'mariadb' | 'mssql' | 'sqlite' | 'duckdb'
>

type Mark = {
	viewBox?: string
	strokeWidth?: number
	shape: ReactNode
}

const MARKS: Record<MarkedEngine, Mark> = {
	postgres: {
		viewBox: '0 0 32 32',
		strokeWidth: 1.45,
		shape: (
			<>
				<path d='M15.4 3C11 1.6 4.1.3 2.2 5.3.8 9 3.5 22.1 6 22.1c1.1 0 2.8-2.2 4.9-4.8m7-14.2C22 .6 30 1.8 30 5.4c0 3.8-2.5 10.1-5.3 13.1' />
				<path d='M14.4 19.1c-1.6.1-2.1-.6-2.8-1.2-2.6.6-4.1-2.3-3.8-5.2.3-2.9-.3-3.1.6-5.6C9.8 3.1 12 2.2 16 2.6c4.2.4 7.7 3.5 8.5 7.3-2.4-.5-5.4-.1-5.4 2.4 0 2.7 1.6 5.3 1.8 7.3.2 1.7-.5 6.9-1.3 8.4-1.1 2.1-4.9 2.9-5.3.2-.3-2.2.1-5.8.1-9.1Z' />
				<path d='M8 10.2c2.6-1.4 6.1-1.2 6.4 1.7.3 3.1-2 4.6-2.8 6m12.9-8c-.2 1.8.6 5.7-.9 7.1-1.3 1.3 1.6 2.8 5.6 1.8 2.6-.6.7 2-2.6 2.6-2.4.5-4.3.2-5.7-.8M11.5 18c-.6 2.6-2.6 2.5-4.1 3.2-2 .9 3.4 3.2 6.9-.5' />
				<path d='m11.5 11.6.7.2m9.2 0 .7-.2' strokeWidth={1.9} />
			</>
		)
	},
	mysql: {
		shape: (
			<path d='M20 17c-4-1-6-4-8-7l-.5 4c-2.4-1-3.8-4.6-4.8-7C5 6 2 4 2 2c1-.7 3 0 5 1 6-.4 9 6 11 10 1.4 1 3.8 2.1 4.2 4.2l-5 .3c.4 1.6 2 3.1 4 4.2-3.3-.5-5.6-2.5-6.3-4.1M8 5.5h.2' />
		)
	},
	mariadb: {
		shape: (
			<>
				<path
					d='M1 18c3 0 5-2 7-5 2-3 5-2 7-5s5-5 8-4c-1 1-3 2-3 5-1 6-4 9-10 9l2-4c-3 3-6 5-11 4Z'
					fill='currentColor'
					strokeWidth={0.8}
				/>
				<path d='m16 15 3 4-6-2M6 16l-4-2 1 3' />
				<circle cx='19' cy='6.8' r='.75' stroke='none' className='fill-card' />
			</>
		)
	},
	mssql: {
		strokeWidth: 1.25,
		shape: (
			<path d='M4 3c15 0 17 10 1 17l15-3C20 9 12 9 4 3Zm1 17C3 9 19 9 19 5L4 3m4 10 11 4m-7-8 2 9M6 16l6 2' />
		)
	},
	sqlite: {
		shape: (
			<path d='M12 3H4v17h7m-2 1C10 13 15 7 20 3M10 15C7 8 18 1 22 2c0 2-1 5-4 7l-3 1 2 1-5 5' />
		)
	},
	duckdb: {
		shape: (
			<g fill='currentColor' stroke='none'>
				<circle cx='9' cy='12' r='8' />
				<rect x='18.5' y='9' width='5' height='6' rx='2.5' />
			</g>
		)
	}
}

type Props = {
	engine: MarkedEngine
	className?: string
}

export function EngineMark({ engine, className }: Props) {
	const { viewBox = '0 0 24 24', strokeWidth = 1.65, shape } = MARKS[engine]

	return (
		<svg
			xmlns='http://www.w3.org/2000/svg'
			viewBox={viewBox}
			className={className}
			fill='none'
			stroke='currentColor'
			strokeWidth={strokeWidth}
			strokeLinecap='round'
			strokeLinejoin='round'
			aria-hidden='true'
			focusable='false'
		>
			{shape}
		</svg>
	)
}
