import { examKeys } from '../../core/choices.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, ChevronLeft, TriangleAlert } from 'lucide-react'
import type { Answer } from '../../core/assessment.ts'
import { command, isDemo, type Draft } from './client.ts'
import { AnswerSheet } from './AnswerSheet.tsx'
import { ScreenTools } from './Shell.tsx'
import { Confirm } from './Confirm.tsx'
import { Prose } from './Prose.tsx'
import { Molecules } from './Molecules.tsx'

type Edit = { cursor: number; questionId?: string; answer?: Answer | null }
export function Exam({
  initial,
  review,
  ended,
  home,
}: {
  initial: Draft
  review: (id: string) => void
  ended: () => void
  home: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'submit' | 'end'>()
  const [error, setError] = useState('')
  const [shortcuts, setShortcuts] = useState(true)
  const [showBlanks, setShowBlanks] = useState(false)
  const lock = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const { items, answers, cursor, id, revision } = draft
  const item = items[cursor]!
  const keys = examKeys(item.options.length)
  const current = answers[item.id]
  const answered = Object.keys(answers).length
  const last = cursor === items.length - 1
  const guessed = current?.kind === 'choice' && current.guessed
  useEffect(() => {
    window.scrollTo(0, 0)
    title.current?.focus({ preventScroll: true })
  }, [cursor])
  const waiting = useRef<Edit[]>([])
  const stored = useRef(initial)
  async function save(change: Edit) {
    if (error || confirm || lock.current) return
    setDraft((previous) => {
      const answers = { ...previous.answers }
      if (change.questionId) {
        if (change.answer) answers[change.questionId] = change.answer
        else delete answers[change.questionId]
      }
      return { ...previous, answers, cursor: change.cursor }
    })
    waiting.current.push(change)
    if (waiting.current.length > 1) return
    setBusy(true)
    try {
      while (waiting.current.length) {
        stored.current = await command<Draft>('save', {
          id,
          revision: stored.current.revision,
          ...waiting.current[0],
        })
        waiting.current.shift()
      }
      setDraft(stored.current)
    } catch {
      waiting.current = []
      setDraft(stored.current)
      setError('저장한 답안을 확인해야 해요. 다시 불러온 뒤 방금 선택한 답을 확인해 주세요.')
    } finally {
      setBusy(false)
    }
  }
  function choose(index: number) {
    const option = item.options[index]
    if (index === item.options.length)
      return save({ cursor, questionId: item.id, answer: { kind: 'unknown' } })
    if (!option || (current?.kind === 'choice' && current.optionId === option.id)) return
    return save({
      cursor,
      questionId: item.id,
      answer: { kind: 'choice', optionId: option.id, guessed: false },
    })
  }
  function toggleGuess() {
    if (current?.kind === 'choice')
      void save({ cursor, questionId: item.id, answer: { ...current, guessed: !current.guessed } })
  }
  // 첫 화면이 보이는 순간부터 현재 문항의 단축키가 동작해야 한다.
  useLayoutEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (
        !shortcuts ||
        confirm ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.repeat ||
        e.isComposing ||
        error
      )
        return
      const key = e.key.toLowerCase()
      const index = key.length === 1 ? keys.toLowerCase().indexOf(key) : -1
      if (index >= 0) {
        e.preventDefault()
        const pick = options.current?.querySelectorAll<HTMLButtonElement>('.pick')[index]
        pick?.focus({ preventScroll: true })
        pick?.scrollIntoView({ block: 'nearest' })
        choose(index)
      }
      if (key === 'g') {
        e.preventDefault()
        toggleGuess()
      }
      if (e.target instanceof HTMLElement && e.target.closest('.prose-scroll')) return
      if (key === 'arrowleft' && cursor > 0) {
        e.preventDefault()
        save({ cursor: cursor - 1 })
      }
      if (key === 'arrowright' && !last && current) {
        e.preventDefault()
        save({ cursor: cursor + 1 })
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })
  async function finish() {
    if (lock.current || waiting.current.length || !confirm) return
    const submit = confirm === 'submit'
    lock.current = true
    setBusy(true)
    setConfirm(undefined)
    try {
      if (submit) {
        await command('submit', { id, revision, key: id })
        review(id)
      } else {
        await command('endForSolutions', { id, revision })
        ended()
      }
    } catch {
      try {
        const latest = await command<Draft>('resume', { id })
        stored.current = latest
        setDraft(latest)
        setError('요청이 반영되지 않았어요. 저장된 답안을 다시 확인하세요.')
      } catch {
        if (submit) review(id)
        else {
          try {
            await command('ended', { id })
            ended()
          } catch {
            setError('종료 상태를 확인하려면 서재에서 교재를 다시 열어 주세요.')
          }
        }
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  async function reload() {
    try {
      stored.current = await command<Draft>('resume', { id })
      setDraft(stored.current)
      setError('')
      title.current?.focus({ preventScroll: true })
    } catch {
      home()
    }
  }
  function move(index: number) {
    if (index === cursor) {
      title.current?.focus()
      window.scrollTo(0, 0)
    } else void save({ cursor: index })
  }
  function submit() {
    const first = items.findIndex((q) => !answers[q.id])
    if (first < 0) setConfirm('submit')
    else {
      setShowBlanks(true)
      move(first)
    }
  }
  const blanks = showBlanks ? items.filter((q) => !answers[q.id]).map((q) => q.number + '번') : []
  return (
    <section className="exam study-layout" aria-busy={busy}>
      <ScreenTools className="exam-progress">
        <strong>
          {answered} / {items.length} 응답
        </strong>
        <span role="status">
          {isDemo ? '기록 안 함' : busy ? '저장 중…' : error ? '확인 필요' : '저장됨'}
        </span>
        <button
          disabled={busy || !!error}
          className="text-action"
          onClick={() => setConfirm('end')}
        >
          종료 후 해설 보기
        </button>
      </ScreenTools>
      <AnswerSheet items={items} answers={answers} current={cursor} onSelect={move} />
      <article className="question sheet">
        {blanks.length > 0 && (
          <p role="alert" className="blank-hint">
            {blanks.join(', ')}이 비어 있어요
          </p>
        )}
        <h1 ref={title} tabIndex={-1} aria-describedby="prompt">
          <Prose inline text={item.number + '번'} />
        </h1>
        {draft.reviewMode === 'transfer' && <small>새 응용 문제</small>}
        {draft.previouslySeen.includes(item.id) && <small>이전에 해설을 본 문제예요.</small>}
        <div id="prompt">
          {item.passage && <Prose className="shared-passage" text={item.passage} />}
          <Prose text={item.prompt} />
          {draft.lesson === 'chemistry' && (
            <Molecules reaction={item.id === 'water' ? 'water' : 'ammonia'} />
          )}
        </div>
        <div className="exam-options" ref={options} role="group" aria-label="보기">
          {[...item.options, null].map((option, i) => {
            const selected = option
              ? current?.kind === 'choice' && current.optionId === option.id
              : current?.kind === 'unknown'
            return (
              <div key={i} className="exam-option">
                <button className="pick" aria-pressed={selected} onClick={() => choose(i)}>
                  <b>{keys[i]}</b>
                  <Prose inline text={option?.text ?? '모르겠음'} />
                </button>
                {option && selected && (
                  <button className="guess" onClick={toggleGuess} aria-pressed={guessed}>
                    {guessed ? '찍었다고 표시했어요' : '찍었어요'}
                  </button>
                )}
              </div>
            )
          })}
        </div>
        <button
          className="text-action clear-answer"
          disabled={!current || !!error}
          onClick={() => {
            void save({ cursor, questionId: item.id, answer: null })
            title.current?.focus({ preventScroll: true })
          }}
        >
          선택 지우기
        </button>
        {error && (
          <div role="alert" className="notice">
            <TriangleAlert size={18} /> {error}{' '}
            <button className="text-action" onClick={reload}>
              다시 불러오기
            </button>
          </div>
        )}
        <div className="exam-nav">
          <button
            className="secondary"
            disabled={cursor === 0 || !!error}
            onClick={() => move(cursor - 1)}
          >
            <ChevronLeft size={18} />
            이전
          </button>
          {last ? (
            <button className="primary" disabled={busy || !!error} onClick={submit}>
              제출하기
            </button>
          ) : (
            <button
              className={current ? 'primary' : 'text-action'}
              disabled={!!error}
              onClick={() => move(cursor + 1)}
            >
              {current ? '다음' : '건너뛰기'}
              <ChevronRight size={18} />
            </button>
          )}
        </div>
        <label className="shortcuts">
          <input
            type="checkbox"
            checked={shortcuts}
            onChange={(e) => setShortcuts(e.target.checked)}
          />
          단축키 사용{' '}
          <span>
            A–{keys.at(-2)} 선택, {keys.at(-1)} 모르겠음, G 찍음, ← → 이동
          </span>
        </label>
      </article>
      {confirm === 'submit' ? (
        <Confirm
          title="답안을 제출할까요?"
          accept="제출 확정"
          no={() => setConfirm(undefined)}
          yes={finish}
        >
          {items.length}문항 중 {answered}개에 응답했어요. 제출하면 채점돼요.
        </Confirm>
      ) : null}
      {confirm === 'end' ? (
        <Confirm
          title="제출하지 않고 끝낼까요?"
          accept="제출 없이 끝내기"
          cancel="계속 풀기"
          no={() => setConfirm(undefined)}
          yes={finish}
        >
          답안은 남지만 채점되지 않아요. 종료하면 이 풀이를 이어갈 수 없어요.
        </Confirm>
      ) : null}
    </section>
  )
}
