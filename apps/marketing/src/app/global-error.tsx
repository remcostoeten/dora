'use client'

import { useState, type FormEvent } from 'react'
import { Satellite } from '@/components/error-satellite'

function goBack() {
    if (window.history.length > 1) window.history.back()
    else window.location.assign('/')
}

function RecoveryActions({ digest }: { digest?: string }) {
    const [reloading, setReloading] = useState(false)
    function reload(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setReloading(true)
        window.location.reload()
    }
    return (
        <form onSubmit={reload}>
            <button type="submit" data-reload disabled={reloading}>
                <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    aria-hidden="true"
                >
                    <path d="M14 2v5H9m5 0a6 6 0 1 0-1 4" />
                </svg>
                {reloading ? 'Reloading…' : 'Reload'}
            </button>
            {!digest && (
                <button type="button" onClick={goBack}>
                    Go back
                </button>
            )}
        </form>
    )
}
export default function GlobalError({
    error
}: {
    error: Error & { digest?: string }
}) {
    const digest = error?.digest
    return (
        <html lang="en">
            <head>
                <title>This page couldn’t load | Dora</title>
                <style>{`
body {
    margin: 0;
    background: #121212;
    color: #ededed;
    font:
        14px/1.5 Inter,
        system-ui,
        sans-serif;
}
main {
    box-sizing: border-box;
    min-height: 100dvh;
    display: grid;
    place-content: center;
    text-align: center;
    padding: 24px;
}
.space {
    display: grid;
    place-items: center;
    height: 148px;
    margin-bottom: 12px;
    background: radial-gradient(#393939 0.8px, transparent 1px) center/12px 12px;
    mask-image: radial-gradient(ellipse, #000 44%, transparent 72%);
}
.satellite {
    width: 156px;
    overflow: visible;
    filter: grayscale(0.82);
}
form {
    display: flex;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
}
small {
    margin-top: 20px;
    color: #aaa;
    overflow-wrap: anywhere;
}
main h1 {
    font-size: 22px;
    line-height: 1.2;
    font-weight: 550;
    letter-spacing: -0.045em;
    margin: 0;
}
main p {
    margin: 10px 0 22px;
    color: #aaa;
}
main button {
    font: inherit;
    cursor: pointer;
    height: 36px;
    border-radius: 7px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    background: transparent;
    color: inherit;
    border: 1px solid #383838;
    padding: 0 14px;
    font-weight: 500;
    vertical-align: middle;
}
main button[data-reload] {
    background: #ededed;
    border-color: transparent;
    color: #121212;

    min-width: 100px;
}
main button:hover,
main button:focus-visible {
    background: #333;
    color: white;
}
@media (prefers-reduced-motion: no-preference) {
    .satellite {
        animation: float 5s ease-in-out infinite;
    }
    .satellite .eyes {
        transform-box: fill-box;
        transform-origin: center;
        animation: blink 4.7s infinite;
    }
    main:has(button:disabled) .satellite {
        animation: seek 0.8s ease-out;
    }
    main button:active {
        transform: scale(0.97);
    }
    @keyframes float {
        0%,
        100% {
            transform: translateY(3px) rotate(-1deg);
        }
        50% {
            transform: translateY(-5px) rotate(2deg);
        }
    }
    @keyframes blink {
        0%,
        45%,
        49%,
        100% {
            transform: scaleY(1);
        }
        47% {
            transform: scaleY(0.06);
        }
    }
    @keyframes seek {
        30% {
            transform: translateY(-10px) rotate(14deg);
        }
        70% {
            transform: rotate(-8deg);
        }
    }
}
`}</style>
            </head>
            <body>
                <main>
                    <div className="space">
                        <Satellite />
                    </div>
                    <h1>This page couldn’t load</h1>
                    <p>
                        {digest
                            ? 'A server error occurred. Reload to try again.'
                            : 'Reload to try again, or go back.'}
                    </p>
                    <RecoveryActions digest={digest} />
                    {digest && <small>Error ID {digest}</small>}
                </main>
            </body>
        </html>
    )
}
