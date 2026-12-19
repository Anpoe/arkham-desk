export default function PrepArt() {
  return (
    <svg
      className="prep-art"
      viewBox="0 0 480 240"
      aria-hidden="true"
      fill="none"
      stroke="var(--gold)"
      strokeWidth="1.45"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <g opacity=".45">
        <circle cx="254" cy="124" r="107" strokeDasharray="2 6" />
        <circle cx="254" cy="124" r="99" />
        <path d="M35 194h407M53 200h347M133 206h247M123 212h180" />
        {Array.from({ length: 36 }, (_, i) => (
          <path
            key={i}
            d={i % 3 ? 'M254 22v6' : 'M254 14v17'}
            transform={'rotate(' + i * 10 + ' 254 124)'}
          />
        ))}
      </g>
      <g transform="translate(214 127) rotate(-9)">
        <path
          d="M-132-53-47-70 37-51 133-69V60L37 78-47 60-132 77Z"
          fill="var(--bg-panel)"
          strokeWidth="2"
        />
        <path
          d="M-123-46-47-61 37-42 124-59V52L37 69-47 51-123 66Z M-47-69V60M37-51V78"
          opacity=".72"
        />
        <g opacity=".65">
          <path d="M-121 4l28-21 11 6 18-30 27 40 14-18 20 24M-81-11l9 2 7-19 12 15 7-2M-116 43q18-14 35-6t25-7q4-12 22-10t24 14 26 11 24-20 31-19M47-4q8-23 28-20t42-13" />
          {Array.from({ length: 6 }, (_, i) => (
            <path
              key={i}
              transform={'translate(' + (i * 9 - 110) + ' ' + ((i % 2) * 8 + 11) + ')'}
              d="M0 0v12M-4 8 0-2 4 8Z"
            />
          ))}
        </g>
        <path
          d="M-97 52C-55 64-50-4-13 6S26 38 59 2 87-24 99-28"
          strokeDasharray="4 5"
          strokeWidth="2"
        />
        <path d="M-102 47l10 10m0-10-10 10M92-35l14 14m0-14L92-21" strokeWidth="2.5" />
      </g>
      <g transform="translate(158 162)" fill="var(--bg-panel)">
        <circle r="55" strokeWidth="2.4" />
        <circle r="50" />
        <circle r="45" strokeDasharray="1 4" strokeWidth="4" />
        {[0, 90, 180, 270].map((deg) => (
          <g key={deg} transform={'rotate(' + deg + ')'}>
            <path d="M0-42 10-10 28-28 13 0 0 0-10-10Z" />
            <path d="M0-42V0L-10-10Z" fill="var(--gold)" />
          </g>
        ))}
        <circle r="6" fill="var(--gold)" />
      </g>
      <g fill="var(--bg-panel)" strokeWidth="2">
        <path d="M321 139Q322 63 414 22L404 51 379 69 402 61Q387 108 357 113L376 115Q358 136 321 139Z" />
        <path d="M290 188Q343 89 414 22L355 92 300 182Z" fill="var(--gold)" />
        <path
          d="M323 132l9-32m3 15 6-34m7 15 9-31m5 16 11-29m4 11 10-21m-55 87 30-12m-20-4 39-18m-26 2 36-20m-20 1 24-22"
          opacity=".68"
        />
      </g>
      {[
        [66, 69],
        [201, 26],
        [301, 32],
        [430, 109],
        [392, 150],
        [99, 34],
        [41, 137],
      ].map(([x, y], i) => (
        <path
          key={x}
          transform={'translate(' + x + ' ' + y + ') scale(' + (i % 2 ? 0.6 : 1) + ')'}
          d="M0-10 2-2 9 0 2 2 0 10-2 2-9 0-2-2Z"
          fill="var(--gold)"
        />
      ))}
    </svg>
  )
}
