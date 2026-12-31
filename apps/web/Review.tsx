import { Fragment, useEffect, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { reviewedConcepts } from '../../core/review-schedule.ts'
import type { Answers } from '../../core/assessment.ts'
import {
  command,
  type Chapter,
  type Result,
  type Change,
  type Reading,
  type Volume,
} from './client.ts'
import { ChosenOption, Explanations } from './Panel.tsx'
import { TroubleMark } from './TroubleMark.tsx'
import { Confirm } from './Confirm.tsx'
import { AnswerSheet } from './AnswerSheet.tsx'
import { Comparison } from './Comparison.tsx'
import { ReviewDate } from './ReviewDate.tsx'

function NextReview({ book, data }: { book: Volume; data: Result }) {
  // The shelf reflects the latest attempt, not the date of a historical result.
  if (book.latest !== data.id) return null
  const concepts = reviewedConcepts(data.report, new Map(data.questions.map((q) => [q.id, q])))
  let first: Volume['sections'][number] | undefined
  for (const section of book.sections) {
    if (!section.review || !concepts.has(section.id)) continue
    if (!first?.review || section.review.days < first.review.days) first = section
  }
  if (!first?.review || first.review.days <= 0) return null
  const reason = first.trouble
    ? '헷갈린 개념은 하루 뒤에 다시 풀어요.'
    : data.reviewMode === 'repeat' && first.review.interval >= 3
      ? '기존 문제로 복습해 ' + first.review.interval + '일 간격으로 다시 풀어요.'
      : first.review.interval === 1
        ? '같은 날 다시 맞혀도 다음 날 한 번 더 풀어요.'
        : '확실히 맞혀서 ' + first.review.interval + '일 간격으로 복습해요.'
  return (
    <p>
      <strong>
        <ReviewDate review={first.review} />
      </strong>{' '}
      / {first.title}
      <br />
      {reason}
    </p>
  )
}

function evidence(data: Result, concept: string) {
  const review = data.report.reviews.find((r) => r.conceptId === concept)!
  return review.signals.map((signal) => {
    const question = data.questions.find((q) => q.id === signal.questionId)!
    const number = question.number + '번'
    if (signal.kind === 'unknown') return { sentence: number + '은 모르겠다고 했어요.' }
    if (signal.kind !== 'incorrect') return { sentence: number + '은 찍어서 맞혔어요.' }
    const text = question.options.find((o) => o.id === signal.optionId)!.text
    return {
      sentence: (
        <>
          {number}에서 <ChosenOption text={text} />.
        </>
      ),
      text,
    }
  })
}

export function Review({
  comparison,
  data,
  book,
  chapter,
  read,
  practice,
  retake,
  invalidate,
  openBook,
}: {
  comparison?: string
  data: Result
  book: Volume
  chapter: Chapter
  read: (next: Reading) => void
  practice: (id: string, concept: string) => void
  retake: () => void
  invalidate: () => void
  openBook: (concept?: string) => void
}) {
  const [selected, select] = useState<Change | undefined>(() =>
    data.changes.find(
      (c) => c.conceptId === comparison && c.state === 'pending' && c.action === 'revise',
    ),
  )
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const { report, questions, id } = data
  const { counts, score, results } = report
  const [changes, setChanges] = useState(data.changes)
  const [offline, setOffline] = useState(false)
  const [cloud, setCloud] = useState(false)
  const [cloudConcept, setCloudConcept] = useState('')
  const [configured, setConfigured] = useState(false)
  const explanations = useRef<HTMLDivElement>(null)
  const triggers = useRef(new Map<string, HTMLButtonElement>())
  const canRetake = report.reviews.some((review) => review.signals.length)
  useEffect(() => {
    if (!canRetake) return
    command<{ configured: boolean; cloud?: boolean }>('localAI').then(
      (status) => {
        setConfigured(status.configured === true)
        setCloud(status.cloud === true)
      },
      () => setConfigured(false),
    )
  }, [id, canRetake])
  useEffect(() => {
    if (
      offline ||
      busy ||
      !changes.some((c) => c.state === 'pending' && c.preparation === 'running')
    )
      return
    let disposed = false
    const timer = setTimeout(async () => {
      try {
        const latest = await command<Result>('review', { id })
        if (!disposed) setChanges(latest.changes)
      } catch {
        if (!disposed) setOffline(true)
      }
    }, 800)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [id, changes, offline, busy])
  async function refresh(retry: boolean, concept?: string) {
    setBusy(true)
    try {
      const latest = concept
        ? await command<Result>('cloudRevision', {
            id,
            concept,
            confirmed: true,
            confirmedRequests: 2,
          })
        : await command<Result>(retry ? 'prepareRevisions' : 'review', { id })
      setChanges(latest.changes)
      setOffline(false)
    } catch {
      setOffline(true)
    } finally {
      setBusy(false)
    }
  }
  if (selected) {
    const reasons = evidence(data, selected.conceptId)
    const reason = reasons.find((r) => r.text) ?? reasons[0]!
    return (
      <Comparison
        id={id}
        book={book}
        part={chapter.find((s) => s.id === selected.conceptId)!}
        change={selected}
        reason={reason.sentence}
        highlight={reason.text}
        read={read}
        close={() => {
          select(undefined)
          requestAnimationFrame(() => triggers.current.get(selected.conceptId)?.focus())
        }}
      />
    )
  }
  const answers: Answers = Object.fromEntries(
    results.flatMap((r) => (r.answer ? [[r.questionId, r.answer]] : [])),
  )
  const correct = Object.fromEntries(questions.map((q) => [q.id, q.correctId]))
  function showQuestion(index: number) {
    const problem =
      explanations.current?.querySelectorAll<HTMLDetailsElement>('details.problem')[index]
    if (!problem) return
    problem.open = true
    problem.querySelector('summary')?.focus({ preventScroll: true })
    problem.scrollIntoView({ block: 'start' })
  }
  function proposal(c: Change) {
    const signals = evidence(data, c.conceptId)
    const pending = c.state === 'pending'
    const preparing = pending && c.preparation === 'running'
    const retry = pending && (c.preparation === 'waiting' || c.preparation === 'failed')
    const ready = pending && c.action === 'revise'
    const status =
      c.state === 'applied'
        ? '바뀐 설명을 교재에 넣었어요.'
        : c.state === 'conflict'
          ? '교재가 달라졌어요. 지금 설명을 확인해 주세요.'
          : preparing
            ? '제출한 답을 바탕으로 설명을 준비하고 있어요. 채점 결과는 저장됐어요.'
            : ready
              ? '바뀐 설명이 준비됐어요.'
              : c.reason
    return (
      <article className="change" key={c.conceptId}>
        <h3>
          <TroubleMark />
          {chapter.find((s) => s.id === c.conceptId)!.title}
        </h3>
        <p>
          {signals.slice(0, 3).map((r, i) => (
            <Fragment key={i}>
              {i > 0 && ' '}
              {r.sentence}
            </Fragment>
          ))}
          {signals.length > 3 && <small> 외 {signals.length - 3}문항</small>}
        </p>
        <p role="status">{status}</p>
        {!preparing && (
          <div className="actions">
            {ready ? (
              <button
                className="text-action"
                ref={(node) => {
                  if (node) triggers.current.set(c.conceptId, node)
                  else triggers.current.delete(c.conceptId)
                }}
                onClick={() => select(c)}
              >
                바뀐 설명 보기
              </button>
            ) : c.available && c.state !== 'conflict' ? (
              <button className="text-action" onClick={() => practice(id, c.conceptId)}>
                새 사례 풀기
              </button>
            ) : (
              <button className="text-action" onClick={() => openBook(c.conceptId)}>
                교재에서 읽기
              </button>
            )}
            {cloud && retry && (
              <button
                className="text-action"
                disabled={busy}
                onClick={() => setCloudConcept(c.conceptId)}
              >
                Ollama Cloud로 설명 만들기
              </button>
            )}
            {retry && configured && (
              <button className="text-action" disabled={busy} onClick={() => refresh(true)}>
                {c.preparation === 'failed' ? '설명 다시 준비' : '로컬 AI로 설명 만들기'}
              </button>
            )}
          </div>
        )}
      </article>
    )
  }
  return (
    <section className="review study-layout">
      <header className="summary">
        <h1>
          {score
            ? score.denominator + '문항 중 ' + score.correct + '문항을 맞혔어요'
            : '채점할 문항이 없어요'}
        </h1>
        {data.reviewMode === 'transfer' && score && (
          <p>
            {counts.incorrect || counts.unknown
              ? '새 응용 문제에서 막힌 부분을 아래에서 확인해 보세요.'
              : counts.guessedCorrect
                ? '새 응용 문제에서 아직 확신이 없었어요.'
                : '새 응용 문제를 맞혔어요. 어떤 조건을 보고 판단했는지 말로 설명해 보세요.'}
          </p>
        )}
        {data.reviewMode === 'repeat' && score && (
          <p>
            기존 문제를 다시 푼 결과예요. 새 상황에서도 풀 수 있는지는 다음 응용 문제로 확인해
            보세요.
          </p>
        )}
        {counts.guessedCorrect > 0 && (
          <p>찍어서 맞힌 {counts.guessedCorrect}문항은 다시 볼 문제에 넣었어요</p>
        )}
        {counts.held > 0 && <p>{counts.held}문항은 채점을 보류했어요.</p>}
        <NextReview book={book} data={data} />
      </header>
      <AnswerSheet
        items={questions}
        answers={answers}
        results={results}
        correct={correct}
        onSelect={showQuestion}
      />
      <div className="review-body sheet">
        {changes.length > 0 && <h2>교재에서 다시 볼 곳</h2>}
        {offline && (
          <div role="alert" className="notice">
            <TriangleAlert size={18} /> 설명 준비 상태를 확인하지 못했어요.{' '}
            <button className="text-action" disabled={busy} onClick={() => refresh(false)}>
              다시 확인
            </button>
          </div>
        )}
        {changes.map(proposal)}
        <div ref={explanations}>
          <h2>문제별 해설</h2>
          <Explanations questions={questions} answers={answers} chapter={chapter} />
        </div>
        <footer>
          {canRetake && (
            <button className="primary" onClick={retake}>
              틀린 문제만 다시 풀기
            </button>
          )}
          <button className={canRetake ? 'secondary' : 'primary'} onClick={() => openBook()}>
            교재로 돌아가기
          </button>
        </footer>
        <button className="text-action invalidate" onClick={() => setConfirm(true)}>
          기록에서 빼기
        </button>
        {cloudConcept && (
          <Confirm
            title="이 개념의 설명을 보강할까요?"
            accept="이 개념만 전송"
            no={() => setCloudConcept('')}
            yes={() => {
              setCloudConcept('')
              void refresh(true, cloudConcept)
            }}
          >
            <p>{chapter.find((part) => part.id === cloudConcept)?.title}</p>
            <p>
              이 개념의 원문, 현재 설명, 고른 보기나 미결정 표시, AI가 쓴 설명을 Ollama Cloud의
              DeepSeek V4.1 Flash로 보내요. 점수는 보내지 않아요.
            </p>
            <p>
              작성과 검증에 최대 2회 요청해요. 계정 사용량에 반영되고 요금이 발생할 수 있어요.
              교재에 넣기 전에 직접 검토할 수 있어요.
            </p>
          </Confirm>
        )}
        {confirm && (
          <Confirm
            title="이번 풀이를 기록에서 뺄까요?"
            accept="기록에서 빼기"
            no={() => setConfirm(false)}
            yes={invalidate}
          >
            이번 풀이의 점수와 아직 반영하지 않은 제안은 더 이상 쓰지 않아요. 답안은 이 기기에
            남아요. 이미 교재에 넣은 설명은 그대로 남아요. 기록에 다시 넣을 수 없어요.
          </Confirm>
        )}
      </div>
    </section>
  )
}
