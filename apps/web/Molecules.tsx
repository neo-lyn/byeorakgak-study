import { useId } from 'react'
import './molecules.css'

const colors = {
  H: ['#fff', '#e5f5ff', '#92b7d2'],
  O: ['#ffae8f', '#f44b39', '#b7181c'],
  N: ['#8bd9ff', '#3484ed', '#1848b7'],
}
type Element = keyof typeof colors
type Atom = [Element, number, number, number]
const geometry: Record<string, Atom[]> = {
  'H₂': [
    ['H', 31, 40, 17],
    ['H', 59, 29, 17],
  ],
  'O₂': [
    ['O', 28, 29, 21],
    ['O', 62, 42, 21],
  ],
  'N₂': [
    ['N', 28, 42, 21],
    ['N', 62, 29, 21],
  ],
  'H₂O': [
    ['O', 45, 27, 23],
    ['H', 21, 47, 16],
    ['H', 69, 47, 16],
  ],
  'NH₃': [
    ['H', 18, 39, 15],
    ['H', 72, 39, 15],
    ['N', 45, 26, 22],
    ['H', 45, 55, 15],
  ],
}
type Group = [string, string, number]
const reactions: Record<'pair' | 'water' | 'ammonia', { before: Group[]; after: Group[] }> = {
  pair: {
    before: [
      ['수소', 'H₂', 2],
      ['산소', 'O₂', 1],
    ],
    after: [['물', 'H₂O', 2]],
  },
  water: {
    before: [
      ['수소', 'H₂', 4],
      ['산소', 'O₂', 3],
    ],
    after: [
      ['물', 'H₂O', 4],
      ['산소', 'O₂', 1],
    ],
  },
  ammonia: {
    before: [
      ['질소', 'N₂', 2],
      ['수소', 'H₂', 9],
    ],
    after: [
      ['암모니아', 'NH₃', 4],
      ['수소', 'H₂', 3],
    ],
  },
}
export function Molecules({
  reaction,
  after = false,
}: {
  reaction: keyof typeof reactions
  after?: boolean
}) {
  const name = useId()
  const groups = reactions[reaction][after ? 'after' : 'before']
  return (
    <figure className="molecules">
      <figcaption>
        {after ? '반응 후' : '반응 전'}
        <span>H 수소　{reaction === 'ammonia' ? 'N 질소' : 'O 산소'}</span>
      </figcaption>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          {Object.entries(colors).map(([symbol, [start, mid, end]]) => (
            <radialGradient key={symbol} id={name + symbol} cx="34%" cy="24%" r="78%">
              <stop stopColor={start} />
              <stop offset=".55" stopColor={mid} />
              <stop offset="1" stopColor={end} />
            </radialGradient>
          ))}
        </defs>
      </svg>
      {groups.map(([label, formula, count], index) => (
        <div className="substance" key={formula}>
          <b>
            {label} {count}개
            <small>
              {formula}
              {after && index === 1 ? ' · 남음' : ''}
            </small>
          </b>
          <div className="models" data-count={count} aria-hidden="true">
            {Array.from({ length: count }, (_, i) => (
              <svg key={i} viewBox="0 0 90 72">
                {geometry[formula]!.map(([symbol, x, y, r], j) => (
                  <g key={j}>
                    <circle
                      cx={x}
                      cy={y}
                      r={r}
                      fill={'url(#' + name + symbol + ')'}
                      stroke="#ffffff66"
                      strokeWidth=".9"
                    />
                    <text
                      x={x}
                      y={y}
                      dy=".35em"
                      textAnchor="middle"
                      fill={symbol === 'H' ? '#173150' : '#fff'}
                      fontSize={r}
                      fontWeight="800"
                    >
                      {symbol}
                    </text>
                  </g>
                ))}
              </svg>
            ))}
          </div>
        </div>
      ))}
    </figure>
  )
}
