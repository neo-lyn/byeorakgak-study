import { choiceLabels, examKeys } from '../../core/choices.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Answers, Question } from '../../core/assessment.ts'
import { Evidence, optionEvidence } from './Evidence.tsx'
import { Prose } from './Prose.tsx'
import { command, type Chapter } from './client.ts'

function objectParticle(text: string) {
  const last =
    text
      .replace(/<\/(?:b|strong|em|i|code)>/gi, '')
      .match(/[가-힣a-z0-9](?=[^가-힣a-z0-9]*$)/i)?.[0] ?? ''
  if (/[가-힣]/.test(last)) return (last.charCodeAt(0) - 0xac00) % 28 ? '을' : '를'
  return /[013678lmnr]/i.test(last) ? '을' : '를'
}

export function ChosenOption({ text }: { text: string }) {
  return (
    <>
      <Prose inline text={text} />
      {objectParticle(text)} 골랐어요
    </>
  )
}

export function Panel({
  title,
  modal,
  onClose,
  children,
}: {
  title: string
  modal: boolean
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [width, setWidth] = useState('400')
  useEffect(() => {
    const node = dialog.current
    if (modal) node?.showModal()
    closeButton.current?.focus()
    return () => node?.close()
  }, [modal])
  const content = (
    <>
      <div className="panel-title">
        <h2>{title}</h2>
        {modal ? null : (
          <select aria-label="패널 너비" value={width} onChange={(e) => setWidth(e.target.value)}>
            <option value="360">좁게</option>
            <option value="400">기본 너비</option>
            <option value="480">넓게</option>
          </select>
        )}
        <button ref={closeButton} className="icon" aria-label="닫기" onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="panel-body">{children}</div>
    </>
  )
  if (modal)
    return (
      <dialog
        className="panel"
        ref={dialog}
        aria-label={title}
        onCancel={(e) => {
          e.preventDefault()
          onClose()
        }}
      >
        {content}
      </dialog>
    )
  return (
    <aside className="panel" aria-label={title} data-width={width}>
      {content}
    </aside>
  )
}

type SourceLinks = { chapter: Chapter; showSource: (i: number, trigger: HTMLButtonElement) => void }
export function Explanations({
  questions,
  source,
  answers,
  chapter = source?.chapter,
}: {
  questions: Question[]
  source?: SourceLinks
  answers?: Answers
  chapter?: Chapter
}) {
  const [opened, setOpened] = useState(
    () => new Set(questions.filter((q, i) => (answers ? missed(q) : i === 0)).map((q) => q.id)),
  )
  function missed(q: Question) {
    const answer = answers?.[q.id]
    return answer?.kind !== 'choice' || answer.guessed || answer.optionId !== q.correctId
  }
  const all = opened.size === questions.length
  return (
    <>
      {questions.length >= 3 && (
        <button
          className="text-action toggle-problems"
          onClick={() => setOpened(new Set(all ? [] : questions.map((q) => q.id)))}
        >
          {all ? '모두 접기' : '모두 펼치기'}
        </button>
      )}
      {!questions.length && <p>이 교재에는 문제가 없어요.</p>}
      {questions.map((q) => {
        const answer = answers?.[q.id]
        const index = chapter?.findIndex((s) => s.id === q.conceptId) ?? -1
        const section = chapter?.[index]
        const { quotes, reasons, conclusion, difference } = optionEvidence(q, answer)
        return (
          <details
            className="problem"
            data-evidence={quotes.size > 0 || undefined}
            key={q.id}
            open={opened.has(q.id)}
            onToggle={(e) => {
              const open = e.currentTarget.open
              setOpened((previous) => {
                if (previous.has(q.id) === open) return previous
                const next = new Set(previous)
                if (open) next.add(q.id)
                else next.delete(q.id)
                return next
              })
            }}
          >
            <summary>
              <small>
                {
                  {
                    workbook: '제공 문제',
                    generated: '예상 문제',
                    verified_past_exam: '기출',
                    adapted: '변형',
                  }[q.origin]
                }{' '}
                · {q.number}번
              </small>
              <Prose inline text={q.prompt} />
            </summary>
            {q.passage && <Prose className="shared-passage" text={q.passage} />}
            {q.note?.trim() && q.note.trim() !== q.solution.trim() && (
              <div className="learner-note">
                <b>함께 넣은 해설</b>
                <Prose text={q.note} />
              </div>
            )}
            <div className="solution">
              {q.verification?.reason.trim() && <b>AI 풀이</b>}
              <Prose text={q.solution} />
              {conclusion && <Prose text={conclusion} />}
            </div>
            {difference && (
              <div className="choice-difference" role="group" aria-label="내 답과 정답의 차이">
                <b>
                  {'kind' in difference && difference.kind === 'argument'
                    ? `함수의 ${difference.index + 1}번째 인수가 달라요.`
                    : `${difference.index + 1}번째 항목이 달라요.`}
                </b>
                <dl>
                  <div>
                    <dt>내 답</dt>
                    <dd>
                      <Prose inline text={difference.selected} />
                    </dd>
                  </div>
                  <div>
                    <dt>정답</dt>
                    <dd>
                      <Prose inline text={difference.correct} />
                    </dd>
                  </div>
                </dl>
              </div>
            )}
            <ol>
              {q.options.map((option, j) => (
                <li key={option.id}>
                  <strong>
                    <span className={q.correctId === option.id ? 'pen-ring' : 'option-letter'}>
                      {choiceLabels[j]}
                    </span>{' '}
                    <Prose inline text={option.text} />
                    {q.correctId === option.id && <span className="correct">정답</span>}
                    {answer?.kind === 'choice' && answer.optionId === option.id && (
                      <span className="my-answer">내 답{answer.guessed && ' (찍음)'}</span>
                    )}
                  </strong>
                  {reasons[j]?.trim() && <Prose text={reasons[j]!} />}
                </li>
              ))}
              {answer?.kind === 'unknown' && (
                <li>
                  <strong>
                    <span className="option-letter">{examKeys(q.options.length).at(-1)}</span>{' '}
                    모르겠음
                    <span className="my-answer">내 답</span>
                  </strong>
                </li>
              )}
            </ol>
            <Evidence
              question={q}
              answer={answer}
              quotes={quotes}
              location={source ? undefined : section?.source.location}
            />
            {source && section && (
              <button
                className="text-action reference"
                onClick={(e) => source.showSource(index, e.currentTarget)}
              >
                근거 · {section.title} · {section.source.location}
              </button>
            )}
          </details>
        )
      })}
    </>
  )
}
export function Solutions({ lesson, source }: { lesson: string; source: SourceLinks }) {
  const [items, setItems] = useState<Question[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let ignore = false
    command<Question[]>('solutions', { lesson }).then(
      (data) => {
        if (!ignore) setItems(data)
      },
      (e) => {
        if (!ignore) setError(e.message)
      },
    )
    return () => {
      ignore = true
    }
  }, [lesson])
  if (error) return <p role="alert">{error}</p>
  if (!items) return <p role="status">해설을 불러오는 중…</p>
  return <Explanations questions={items} source={source} />
}
