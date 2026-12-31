import { choiceLabels } from '../../core/choices.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Answer, Answers, Report } from '../../core/assessment.ts'
import type { Draft } from './client.ts'

type SheetProps = {
  items: Draft['items']
  answers: Answers
  onSelect: (index: number) => void
} & (
  | { current: number; results?: never; correct?: never }
  | { current?: never; results: Report['results']; correct: Record<string, string> }
)

function stateOf(answer?: Answer) {
  if (!answer) return '미응답'
  if (answer.kind === 'unknown') return '모르겠음'
  return answer.guessed ? '찍음' : '응답함'
}
const marks = {
  correct: { label: '정답', path: 'M26 8C20 0 5 5 4 16S14 32 24 25C31 20 30 9 22 5' },
  incorrect: { label: '오답', path: 'M27 3L5 29' },
  unknown: { label: '모르겠음', path: 'M16 3L3 27L29 26L16 3' },
  held: { label: '채점 보류', path: '' },
  unanswered: { label: '미응답', path: '' },
}

export function AnswerSheet({ items, answers, current, results, correct, onSelect }: SheetProps) {
  const [expanded, setExpanded] = useState(false)
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const row = active.current
    const list = row?.parentElement
    if (!row || !list) return
    const bottom = row.offsetTop + row.offsetHeight
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight
  }, [current, expanded])
  const statuses = results && new Map(results.map((r) => [r.questionId, r.status]))
  const start = Math.max(0, Math.min((current ?? 0) - 6, items.length - 12))
  return (
    <nav className="answer-sheet" aria-label="답안지">
      <div className="sheet-heading">
        <h2>답안지</h2>
        {results &&
          (['incorrect', 'unknown'] as const).map((status) => {
            const matches = items.flatMap((item, index) =>
              statuses?.get(item.id) === status ? [index] : [],
            )
            const first = matches[0]
            if (first === undefined) return null
            return (
              <button
                key={status}
                className="text-action"
                aria-description="첫 번째 해당 문항의 해설로 이동"
                onClick={() => onSelect(first)}
              >
                {marks[status].label} {matches.length}문항
              </button>
            )
          })}
      </div>
      {current !== undefined && (
        <button
          className="answer-strip"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          답안지{' '}
          <b>
            {current + 1} / {items.length}
          </b>
          <span aria-hidden="true">
            {items.slice(start, start + 12).map((item, i) => (
              <i
                key={item.id}
                data-current={i + start === current}
                data-state={stateOf(answers[item.id])}
              />
            ))}
          </span>
          <ChevronDown size={16} />
        </button>
      )}
      <div
        className="answer-rows"
        data-five={items.some((item) => item.options.length === 5) || undefined}
      >
        {items.map((item, i) => {
          const answer = answers[item.id]
          const state = stateOf(answer)
          const choice =
            answer?.kind === 'choice' ? item.options.findIndex((o) => o.id === answer.optionId) : -1
          const status = statuses?.get(item.id)
          const mark = status && marks[status]
          const ring =
            status === 'incorrect' || status === 'unknown'
              ? item.options.findIndex((o) => o.id === correct?.[item.id])
              : -1
          const label =
            item.number +
            '번 ' +
            state +
            (choice >= 0 ? ', ' + choiceLabels[choice] : '') +
            (mark && mark.label !== state ? ', ' + mark.label : '') +
            (ring >= 0 ? ', 정답 ' + choiceLabels[ring] : '')
          return (
            <button
              key={item.id}
              ref={i === current ? active : null}
              aria-label={label}
              aria-current={i === current ? 'step' : undefined}
              onClick={() => {
                setExpanded(false)
                onSelect(i)
              }}
            >
              <b>
                {item.number}
                {mark?.path && (
                  <svg viewBox="0 0 32 32" role="img" aria-label={mark.label}>
                    <path d={mark.path} />
                  </svg>
                )}
              </b>
              {[...choiceLabels.slice(0, item.options.length), '모르겠음'].map((letter, j) => (
                <span
                  key={letter}
                  data-state={
                    j === choice || (j === item.options.length && answer?.kind === 'unknown')
                      ? state
                      : undefined
                  }
                  data-key={j === ring || undefined}
                >
                  {letter}
                </span>
              ))}
              <small>{state === '찍음' ? '찍음' : ''}</small>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
