import { m } from 'framer-motion'
import { ArrowDown, KeyRound, Link2, Table2 } from 'lucide-react'
import {
    findTable,
    type TDemoColumn as TColumn
} from '@/components/hero-app-demo-tables'
import { cn } from '@/shared/helpers/cn'

type TSelection = {
    activeTable: string
    onSelect: (table: string) => void
}

function renderColumn(column: TColumn) {
    return (
        <span
            key={column.name}
            className="flex h-6 items-center gap-1.5 px-2 sm:px-3"
        >
            {column.kind === 'pk' && (
                <KeyRound className="size-3 shrink-0 text-brand-300" />
            )}
            {column.kind === 'fk' && (
                <Link2 className="size-3 shrink-0 text-brand-500" />
            )}
            <span className="truncate">{column.name}</span>
            <span className="ml-auto hidden text-[11px] text-ink-500 sm:block">
                {column.type.split('(')[0]}
            </span>
        </span>
    )
}

function SchemaTable({
    name,
    activeTable,
    onSelect
}: TSelection & { name: string }) {
    const table = findTable(name)
    const active = name === activeTable
    const columns = table.columns.slice(0, name === 'customers' ? 6 : 4)

    function openTable() {
        onSelect(name)
    }

    return (
        <a
            href="#hero-workbench"
            aria-label={`View ${name} rows`}
            aria-current={active}
            onClick={openTable}
            className={cn(
                'group block min-w-0 border bg-surface-base font-mono text-xs text-ink-300 transition-colors hover:bg-surface-elevated focus-visible:bg-surface-raised focus-visible:outline-none',
                active ? 'border-brand-300/45' : 'border-line-bright'
            )}
        >
            <span
                className={cn(
                    'flex h-9 items-center gap-2 border-b border-line-strong px-2 font-medium transition-colors group-hover:bg-brand-200/10 group-hover:text-brand-200 group-focus-visible:bg-brand-200 group-focus-visible:text-background sm:px-3',
                    active
                        ? 'bg-brand-200/10 text-brand-200'
                        : 'bg-surface-raised text-ink-100'
                )}
            >
                <Table2 className="hidden size-3.5 shrink-0 min-[400px]:block" />
                <span className="truncate">{name}</span>
                <ArrowDown className="ml-auto hidden size-3.5 shrink-0 opacity-50 transition-transform group-hover:translate-y-0.5 group-hover:opacity-100 sm:block" />
            </span>
            <span className="block py-1.5">{columns.map(renderColumn)}</span>
        </a>
    )
}

function Relation({
    active,
    table,
    path
}: {
    active: string
    table: string
    path: string
}) {
    const selected = active === 'customers' || active === table
    return (
        <g>
            <path d={path} opacity=".35" />
            <m.path
                d={path}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: selected ? 1 : 0 }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
            />
        </g>
    )
}

export function HeroSchema(props: TSelection) {
    return (
        <div
            role="group"
            aria-label="Explore the demo tables"
            className="relative isolate mx-auto grid w-full max-w-lg grid-cols-[42%_16%_42%] items-center"
        >
            <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-5 -inset-y-10 -z-10 bg-[radial-gradient(var(--color-line-bright)_1px,transparent_1px)] bg-size-[16px_16px] [mask-image:radial-gradient(ellipse,black_30%,transparent_74%)]"
            />
            <SchemaTable {...props} name="customers" />
            <svg
                aria-hidden="true"
                viewBox="0 0 80 336"
                preserveAspectRatio="none"
                fill="none"
                stroke="currentColor"
                className="h-84 w-full overflow-visible text-brand-400"
            >
                <path d="M0 126H28" />
                <Relation
                    active={props.activeTable}
                    table="orders"
                    path="M28 126Q40 126 40 114V91Q40 79 52 79H80"
                />
                <Relation
                    active={props.activeTable}
                    table="subscriptions"
                    path="M28 126Q40 126 40 138V257Q40 269 52 269H80"
                />
                <g fill="currentColor" stroke="none">
                    <circle cx="0" cy="126" r="3" />
                    <circle cx="80" cy="79" r="3" />
                    <circle cx="80" cy="269" r="3" />
                </g>
            </svg>
            <div className="grid min-w-0 gap-11">
                <SchemaTable {...props} name="orders" />
                <SchemaTable {...props} name="subscriptions" />
            </div>
        </div>
    )
}
