// Fine line landscape for the table folio. Keep the reading area clear.
export function Woodcut() {
  return (
    <svg
      aria-hidden
      className="rt-wood"
      viewBox="0 0 380 128"
      fill="none"
      stroke="currentColor"
      strokeWidth=".85"
    >
      <circle cx="234" cy="51" r="27" fill="currentColor" fillOpacity=".12" />
      <circle cx="234" cy="51" r="32" strokeDasharray="1 4" />
      {Array.from({ length: 29 }, (_, i) => (
        <path
          key={i}
          opacity=".52"
          d={'M234 15v-' + (i % 3 === 0 ? 10 : 4)}
          transform={'rotate(' + (i * 360) / 29 + ' 234 51)'}
        />
      ))}
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          transform={'translate(0 ' + i * 4 + ')'}
          opacity=".48"
          d="M0 114 68 99 88 88 101 90 142 64 156 68 171 56 206 75 233 66 261 70 292 48 306 55 380 21"
        />
      ))}
      {Array.from({ length: 67 }, (_, i) => {
        const x = 10 + i * 5.7,
          h = (9 + ((i * 31) % 29)) * (0.24 + x / 410) + (i % 11 === 0 ? x / 10 : 0)
        return (
          <g
            key={i}
            opacity={0.32 + (i % 5) * 0.13}
            transform={
              'translate(' +
              x +
              ' ' +
              (129 - (x * x) / 4800 - 6 * Math.sin(x / 28)) +
              ') scale(' +
              h / 50 +
              ')'
            }
          >
            <path d="M0 0V-50" />
            {[0, 1, 2, 3, 4, 5, 6, 7].map((j) => (
              <path
                key={j}
                d={'M-' + (j + 3) + ' ' + (-39 + j * 5) + ' l' + (j + 3) + ' -7 ' + (j + 3) + ' 7'}
              />
            ))}
          </g>
        )
      })}
    </svg>
  )
}
