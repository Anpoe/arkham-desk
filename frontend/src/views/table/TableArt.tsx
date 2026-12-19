// Decorative engraving, coloured by the current Grimoire theme.
export default function TableArt({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={className}
      viewBox="0 0 480 240"
      fill="none"
      stroke="var(--gold)"
      strokeWidth="1.35"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <g opacity=".4">
        <circle cx="241" cy="125" r="103" strokeDasharray="1 5" />
        <circle cx="241" cy="125" r="96" />
        <circle cx="241" cy="125" r="91" />
        {Array.from({ length: 48 }, (_, i) => (
          <path
            key={i}
            transform={'rotate(' + i * 7.5 + ' 241 125)'}
            d={i % 6 ? 'M241 24v6' : 'M241 11v23'}
          />
        ))}
        <path d="M16 175h448M42 181h386M63 188h340M95 195h268M89 121h310" />
      </g>
      <g opacity=".75">
        <path d="M54 154l69-56 17 13 55-62 31 41 6-8 26 22 43-47 65 69 11-6 48 40M119 98l-6 29 14-19 8 9 6-6M195 49l-15 43 14-15 3 15 10-17 19 15M301 57l-9 40 14-21 7 20 7-10 15 10M160 130l35-53m101 35 10-36m12 30-5-10" />
        {Array.from({ length: 12 }, (_, i) => (
          <path
            key={i}
            d={
              'M' +
              (192 - i * 2.4) +
              ' ' +
              (63 + i * 3) +
              'l-22 29 M' +
              (302 + i * 2.3) +
              ' ' +
              (64 + i * 2.5) +
              'l21 28'
            }
            opacity=".48"
          />
        ))}
        <path fill="var(--gold)" d="M260 39a24 24 0 1 1-30 35 25 25 0 0 0 30-35Z" />
      </g>
      {[66, 80, 92, 110, 126, 142, 336, 358, 370, 389, 405, 422].map((x, i) => (
        <g
          key={x}
          transform={
            'translate(' + x + ' 174) scale(' + [0.52, 0.75, 1.14, 0.68, 0.96, 0.7][i % 6] + ')'
          }
          opacity={i % 3 === 2 ? 0.87 : 0.54}
        >
          <path
            d="M0 0v-78m-8 28 8-28 9 28-9-8m-14 24L0-60l13 25L0-44m-18 25L0-47l17 30L0-30m-22 22L0-33 22-8 0-16-22 8"
            fill="var(--bg-panel)"
          />
        </g>
      ))}
      {[
        [48, 80],
        [138, 64],
        [232, 45],
        [350, 46],
        [393, 88],
        [442, 129],
        [28, 139],
        [174, 21],
        [279, 25],
        [321, 38],
      ].map(([x, y], i) => (
        <path
          key={x}
          transform={'translate(' + x + ' ' + y + ') scale(' + (i % 2 ? 0.57 : 0.94) + ')'}
          d="M0-10 2-2 9 0 2 2 0 10-2 2-9 0-2-2Z"
          fill="var(--gold)"
        />
      ))}
      <g fill="var(--bg-panel)" strokeWidth="2">
        <path d="M125 135l-36 62 127 20q20 18 43 0l128-20-39-62-110 11Z" />
        <path d="M130 128l-31 62 120 20q18 16 37 0l119-20-30-62-107 12Z" />
        {[false, true].map((flip) => (
          <g key={String(flip)} transform={flip ? 'translate(476 0) scale(-1 1)' : undefined}>
            <path d="M238 214q-19-14-53-13l-83-14 33-63q78-8 103 15Z" />
            <path d="M238 208q-18-15-53-12l-80-13 33-64q68-8 100 20Z" />
            <path d="M238 202q-18-14-54-12l-74-11 34-67q60-6 94 27Z" />
            <path d="M229 190q-27-10-48-8l-58-9 26-54q45-4 80 22Z" strokeWidth="1" opacity=".75" />
            {Array.from({ length: 8 }, (_, i) => (
              <path
                key={i}
                d={'M' + (151 - 2.7 * i) + ' ' + (127 + 5.5 * i) + 'q39 0 68 16'}
                opacity={i % 3 ? 0.46 : 0.77}
                strokeWidth="1"
              />
            ))}
          </g>
        ))}
        <path d="M184 189l-17 35 16-5 9 10 15-38z" fill="var(--bg-card)" />
      </g>
      <g transform="translate(239 111)" fill="var(--bg-panel)" strokeWidth="2">
        <path d="M0-47 42-23 42 23 0 47-42 23-42-23Z" />
        <path
          d="M0-47-28-16-42 23-17 26 0 47 18 26 42 23 28-16 0-47M-42-23-28-16H28L42-23M-28-16-17 26H18L28-16M-28-16 0-3 28-16M0-3-17 26M0-3 18 26"
          fill="none"
        />
        <path d="M0-38-16-20H16Z" fill="var(--gold)" opacity=".55" />
      </g>
    </svg>
  )
}
