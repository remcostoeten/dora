'use client'

import { m } from 'framer-motion'
import { ArrowRight, Download, Terminal } from 'lucide-react'
import { useEffect, useState } from 'react'
import posthog from 'posthog-js'
import { AnimatedFrame } from '@/components/animated-frame'
import { AppDemo } from '@/components/hero-app-demo'
import { InteractiveCube } from '@/components/interactive-cube-lite'
import { ScrollReveal } from '@/components/scroll-reveal'
import {
    findAsset,
    LATEST_RELEASE_URL,
    type TAsset,
    type TDownload,
    type TLatest
} from '@/core/github/release-downloads'

// The hero frame is static (present from first paint), so the content no longer
// waits on a border draw-in — it eases in almost immediately, lightly staggered.
const HERO_FRAME_DELAY = 0
const HERO_CONTENT_START = 80
const HERO_STAGGER = 100

type OsPlatform = 'mac-arm' | 'mac-x64' | 'windows' | 'linux'

const PRIMARY: Record<OsPlatform, TDownload & { os: string }> = {
    'mac-arm': { os: 'macOS', label: 'macOS', suffix: '.dmg' },
    'mac-x64': { os: 'macOS', label: 'macOS', suffix: '.dmg' },
    windows: { os: 'Windows', label: 'Windows', suffix: '_x64-setup.exe' },
    linux: { os: 'Linux', label: 'AppImage', suffix: '_amd64.AppImage' }
}

const PLATFORM_GROUPS = [
    {
        os: 'macOS',
        platforms: ['mac-arm', 'mac-x64'] as OsPlatform[],
        downloads: [
            { label: 'Apple Silicon and Intel', suffix: '.dmg' } as TDownload
        ]
    },
    {
        os: 'Windows',
        platforms: ['windows'] as OsPlatform[],
        downloads: [
            { label: 'x64', suffix: '_x64-setup.exe' } as TDownload,
            { label: 'ARM64', suffix: '_arm64-setup.exe' } as TDownload
        ]
    },
    {
        os: 'Linux',
        platforms: ['linux'] as OsPlatform[],
        downloads: [
            {
                label: 'AppImage x86_64',
                suffix: '_amd64.AppImage'
            } as TDownload,
            { label: '.deb x86_64', suffix: '_amd64.deb' } as TDownload,
            { label: '.rpm x86_64', suffix: '.x86_64.rpm' } as TDownload,
            {
                label: '.tar.gz x86_64',
                suffix: 'x86_64-unknown-linux-gnu.tar.gz'
            } as TDownload,
            {
                label: 'AppImage ARM64',
                suffix: '_aarch64.AppImage'
            } as TDownload,
            { label: '.deb ARM64', suffix: '_arm64.deb' } as TDownload
        ]
    }
]

function detectPlatform(): OsPlatform | null {
    const ua = navigator.userAgent
    // iPadOS reports a Mac user agent, and no Mac has a touch screen.
    const isIpad = /Mac/i.test(ua) && navigator.maxTouchPoints > 1
    if (isIpad || /Android|iPhone|iPad|iPod/i.test(ua)) return null
    if (/Win/i.test(ua)) return 'windows'
    if (/Mac/i.test(ua)) return 'mac-x64'
    return 'linux'
}

function assetUrl(
    assets: TAsset[],
    download: TDownload,
    fallback: string
): string {
    const asset = findAsset(assets, download)
    return asset?.browser_download_url ?? download.fallbackHref ?? fallback
}

function AppleIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
        >
            <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
        </svg>
    )
}

function WindowsIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
        >
            <path d="M3 5.56 9.58 4.6l.003 6.54-6.574.038L3 5.56zm6.576 6.277.005 6.551-6.578-.95V11.8l6.573.037zm.829-7.357L21 3v8.088l-10.593.083L10.405 4.48zM21 11.905l-.003 8.08L10.406 18.52l-.012-6.625L21 11.905z" />
        </svg>
    )
}

function OsIcon({
    platform,
    className
}: {
    platform: OsPlatform
    className?: string
}) {
    if (platform === 'mac-arm' || platform === 'mac-x64')
        return <AppleIcon className={className} />
    if (platform === 'windows') return <WindowsIcon className={className} />
    return <Terminal className={className} />
}

type OsName = (typeof PLATFORM_GROUPS)[number]['os']

const OS_FOR_PLATFORM: Record<OsPlatform, OsName> = {
    'mac-arm': 'macOS',
    'mac-x64': 'macOS',
    windows: 'Windows',
    linux: 'Linux'
}

// A representative platform per OS tab, used purely to pick the right glyph.
const ICON_FOR_OS: Record<OsName, OsPlatform> = {
    macOS: 'mac-arm',
    Windows: 'windows',
    Linux: 'linux'
}

function HeroDownload({ release }: { release: TLatest | null }) {
    const [detected, setDetected] = useState<OsPlatform | null>(null)
    const [activeOs, setActiveOs] = useState<OsName | null>('Linux')

    useEffect(() => {
        const p = detectPlatform()
        setDetected(p)
        setActiveOs(p ? OS_FOR_PLATFORM[p] : null)
    }, [])

    const assets = release?.assets ?? []
    const releaseUrl = release?.htmlUrl ?? LATEST_RELEASE_URL

    const group =
        PLATFORM_GROUPS.find((g) => g.os === activeOs) ?? PLATFORM_GROUPS[0]
    const detectedInTab = detected ? group.platforms.includes(detected) : false

    // The primary action follows the active tab. When the tab matches the
    // visitor's own OS we honour the detected arch; otherwise lead with the
    // group's first (recommended) format.
    const primary: TDownload & { os: string } =
        detectedInTab && detected
            ? PRIMARY[detected]
            : { ...group.downloads[0], os: group.os }
    const primaryUrl = assetUrl(assets, primary, releaseUrl)

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-center gap-3">
                <a
                    href={activeOs ? primaryUrl : '/downloads'}
                    target={activeOs ? '_blank' : undefined}
                    rel="noreferrer"
                    className="group inline-flex h-11 items-center gap-2.5 bg-brand-200 px-5 text-[14px] font-medium text-background transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-brand-100 active:scale-[0.97] motion-reduce:active:scale-100"
                    onClick={() => {
                        if (!activeOs) {
                            posthog.capture('all_downloads_link_clicked')
                            return
                        }
                        posthog.capture('download_clicked', {
                            platform: primary.os,
                            format: primary.label,
                            version: release?.tagName ?? null
                        })
                    }}
                >
                    {activeOs ? (
                        <>
                            <OsIcon
                                platform={ICON_FOR_OS[activeOs]}
                                className="h-4 w-4"
                            />
                            Download for {primary.os}
                        </>
                    ) : (
                        'See all downloads'
                    )}
                    <Download className="h-4 w-4 opacity-60 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:translate-y-px" />
                </a>
                <a
                    href="/app"
                    className="group inline-flex h-11 items-center gap-2 border border-line-strong px-5 text-[14px] text-white/80 transition-[color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-brand-200/50 hover:text-brand-200 active:scale-[0.97] motion-reduce:active:scale-100"
                    onClick={() => posthog.capture('hero_web_app_clicked')}
                >
                    Try it in the browser
                    <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:translate-x-0.5" />
                </a>
            </div>

            <div className="flex flex-col items-start gap-2 text-[12px]">
                <div className="-ml-2 flex items-center gap-0.5">
                    {PLATFORM_GROUPS.map((g) => {
                        const isActive = g.os === activeOs
                        const isDetected =
                            detected !== null &&
                            OS_FOR_PLATFORM[detected] === g.os
                        return (
                            <button
                                key={g.os}
                                type="button"
                                onClick={() => {
                                    setActiveOs(g.os)
                                    posthog.capture(
                                        'download_os_tab_switched',
                                        { os: g.os }
                                    )
                                }}
                                className={`relative flex items-center gap-1.5 px-2 py-1 transition-colors duration-200 ${
                                    isActive
                                        ? 'text-foreground'
                                        : 'text-muted-foreground/55 hover:text-muted-foreground'
                                }`}
                            >
                                {isActive && (
                                    <m.span
                                        layoutId="os-tab-pill"
                                        className="absolute inset-0 bg-white/[0.06]"
                                        transition={{
                                            type: 'spring',
                                            duration: 0.35,
                                            bounce: 0.15
                                        }}
                                    />
                                )}
                                <OsIcon
                                    platform={ICON_FOR_OS[g.os]}
                                    className="relative z-10 h-3 w-3"
                                />
                                <span className="relative z-10">{g.os}</span>
                                {isDetected && (
                                    <span
                                        className="relative z-10 h-1 w-1 rounded-full bg-brand-200"
                                        title="Detected on your system"
                                    />
                                )}
                            </button>
                        )
                    })}
                </div>

                {activeOs ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        {group.downloads.map((d) => {
                            const isPrimary =
                                d.suffix === primary.suffix &&
                                (d.archPattern?.source ?? '') ===
                                    (primary.archPattern?.source ?? '')
                            return (
                                <a
                                    key={d.label}
                                    href={assetUrl(assets, d, releaseUrl)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={`transition-colors duration-150 hover:text-brand-200 ${
                                        isPrimary
                                            ? 'text-muted-foreground'
                                            : 'text-muted-foreground/45'
                                    }`}
                                >
                                    {d.label}
                                </a>
                            )
                        })}
                        <a
                            href="/downloads"
                            className="text-muted-foreground/45 transition-colors duration-150 hover:text-brand-200"
                            onClick={() =>
                                posthog.capture('all_downloads_link_clicked')
                            }
                        >
                            All downloads
                        </a>
                    </div>
                ) : null}
            </div>
        </div>
    )
}

const compactNumber = new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 1
})

function HeroText({
    release,
    downloads
}: {
    release: TLatest | null
    downloads: number | null
}) {
    return (
        <div className="relative z-[3] min-w-0 max-w-[560px]">
            <a
                href="/changelog"
                className="group mb-7 inline-flex items-center gap-2 text-[12px] text-muted-foreground/70 transition-colors duration-150 hover:text-brand-200"
            >
                <span className="h-1.5 w-1.5 rounded-full bg-brand-200" />
                Open source
                {release ? (
                    <>
                        <span className="text-muted-foreground/30">·</span>
                        <span>{release.tagName}</span>
                    </>
                ) : null}
                {downloads ? (
                    <>
                        <span className="text-muted-foreground/30">·</span>
                        <span className="tabular-nums">
                            {compactNumber.format(downloads)} downloads
                        </span>
                    </>
                ) : null}
                <ArrowRight className="h-3 w-3 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:translate-x-0.5" />
            </a>
            <h1 className="max-w-[560px] font-pixel text-[clamp(2.2rem,4.6vw,3.6rem)] font-[500] leading-[1.05] tracking-[0] text-foreground">
                The database
                <br />
                <span className="text-brand-200 [text-shadow:0_0_18px_color-mix(in srgb, var(--color-brand-200) 45%, transparent)]">
                    explorah.
                </span>
            </h1>
            <p className="mt-6 max-w-[440px] [font-family:system-ui,sans-serif] text-[15px] leading-relaxed text-muted-foreground">
                A native, keyboard-first database workbench. Connect Postgres,
                MySQL, SQLite, or Turso, or just drop in a CSV. Then query it in
                SQL, type-safe Drizzle/Prisma, or plain English.
            </p>
            <div className="mt-9">
                <HeroDownload release={release} />
            </div>
        </div>
    )
}

function HeroInteractive() {
    return (
        <div className="hero-cube-stage relative z-[1] flex min-h-[430px] items-center justify-center overflow-visible border-0 outline-none sm:min-h-[520px] lg:min-h-[580px] [&_*]:outline-none">
            <div className="hero-cube-stage relative h-[430px] w-full overflow-visible border-0 outline-none sm:h-[520px] lg:h-[580px]">
                <InteractiveCube className="absolute left-1/2 top-1/2 size-[min(92vw,640px)] -translate-x-1/2 -translate-y-1/2 sm:size-[min(88vw,720px)] lg:size-[clamp(580px,60vw,760px)] xl:size-[clamp(760px,48vw,920px)]" />
            </div>
        </div>
    )
}

export function Hero({
    className = '',
    release,
    downloads = null
}: {
    className?: string
    release: TLatest | null
    downloads?: number | null
}) {
    return (
        <section
            id="hero"
            className={`hero-frame relative z-10 overflow-x-clip ${className}`}
        >
            <AnimatedFrame
                delay={HERO_FRAME_DELAY}
                className="hero-frame overflow-visible px-6 sm:px-8"
            >
                <div className="hero-frame grid min-w-0 grid-cols-1 items-center gap-10 overflow-visible pt-[64px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <ScrollReveal
                        className="relative z-20"
                        rootMargin="0px 0px"
                        delay={HERO_CONTENT_START}
                    >
                        <HeroText release={release} downloads={downloads} />
                    </ScrollReveal>
                    <ScrollReveal
                        className="relative z-0"
                        rootMargin="0px 0px"
                        delay={HERO_CONTENT_START + HERO_STAGGER}
                    >
                        <HeroInteractive />
                    </ScrollReveal>
                </div>
                <ScrollReveal
                    rootMargin="0px 0px"
                    delay={HERO_CONTENT_START + HERO_STAGGER * 2}
                >
                    <AppDemo />
                </ScrollReveal>
            </AnimatedFrame>
        </section>
    )
}
