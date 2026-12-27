export function Satellite() {
    return (
        <svg
            className="satellite"
            viewBox="0 0 420 300"
            fill="none"
            aria-hidden="true"
        >
            <defs>
                <path
                    id="orbit-star"
                    d="M0-10Q1-1 7 0Q1 1 0 10Q-1 1-7 0Q-1-1 0-10"
                />
                <g id="orbit-wing">
                    <rect
                        x="71"
                        y="-31"
                        width="108"
                        height="68"
                        rx="6"
                        fill="#a56964"
                    />
                    <rect
                        x="71"
                        y="-35"
                        width="108"
                        height="66"
                        rx="6"
                        stroke="#ffdbad"
                        strokeWidth="3"
                        fill="#53465d"
                    />
                    <path d="M75-31H175L75 5" fill="#71637c" />
                    <path
                        d="M89-34V30M107-34V30M125-34V30M143-34V30M161-34V30M72-13H178M72 9H178"
                        stroke="#ffcca0"
                        strokeWidth="1.6"
                    />
                </g>
            </defs>
            <path
                d="M-560 -42C155 -44 19 246 194 176C326 57 354 39 700 7"
                stroke="#ffc99e"
                strokeWidth="1.5"
                strokeDasharray="7 9"
                opacity=".23"
            />
            <g fill="#ffbe83">
                <use
                    href="#orbit-star"
                    transform="translate(79 138) scale(1.3)"
                />
                <use href="#orbit-star" transform="translate(351 211)" />
                <use
                    href="#orbit-star"
                    transform="translate(362 197) scale(.46)"
                />
            </g>
            <g transform="translate(208 165) rotate(-21)">
                <path d="M-90 1H90" stroke="#ac7460" strokeWidth="14" />
                <path d="M-90 -2H90" stroke="#ffce96" strokeWidth="6" />
                <use href="#orbit-wing" />
                <use href="#orbit-wing" transform="scale(-1 1)" />
                <rect
                    x="-32"
                    y="38"
                    width="64"
                    height="25"
                    rx="9"
                    fill="#a25844"
                />
                <path
                    d="M-25 54H25"
                    stroke="#ff9957"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray="2 8"
                />
                <path d="M0 -38V-80" stroke="#ffd398" strokeWidth="8" />
                <g transform="translate(0 -84) rotate(-12)">
                    <path d="M-36 0Q-4 53 36 0" fill="#f47b43" />
                    <ellipse
                        rx="36"
                        ry="9"
                        stroke="#ffdc9e"
                        strokeWidth="4"
                        fill="#a0483b"
                    />
                    <path d="M0 1V-19" stroke="#fff0ca" strokeWidth="4" />
                    <circle cy="-20" r="7" fill="#ff874f" />
                </g>
                <rect
                    x="-56"
                    y="-48"
                    width="112"
                    height="100"
                    rx="28"
                    fill="#d7906a"
                />
                <rect
                    x="-56"
                    y="-50"
                    width="112"
                    height="91"
                    rx="28"
                    fill="#ffedc8"
                />
                <rect
                    x="-48"
                    y="-39"
                    width="88"
                    height="62"
                    rx="22"
                    fill="#291e2a"
                />
                <path
                    d="M-40 -17Q-40 -31 -26 -31H-14"
                    stroke="#56404a"
                    strokeWidth="5"
                    strokeLinecap="round"
                />
                <path
                    className="eyes"
                    d="M-25 -9V-1M8 -9V-1"
                    stroke="#eeeeee"
                    strokeWidth="8"
                    strokeLinecap="round"
                />
                <path
                    d="M-13 9Q-9 5 -4 9"
                    stroke="#eeeeee"
                    strokeWidth="3"
                    strokeLinecap="round"
                />
                <circle cx="26" cy="31" r="4" fill="#fa653d" />
            </g>
            <path
                d="M218 43C220 30 242 34 238 47C236 55 226 53 225 62M223 72v.3"
                stroke="#ffbf83"
                strokeWidth="6"
                strokeLinecap="round"
            />
        </svg>
    )
}
