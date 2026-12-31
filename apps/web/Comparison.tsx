import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react'
import {
  command,
  type Change,
  type Chapter,
  type Reading,
  type Result,
  type Volume,
} from './client.ts'
import { SourceQuote } from './Evidence.tsx'
import { Prose } from './Prose.tsx'
import { Revision } from './Revision.tsx'

export function Comparison({
  id,
  book,
  part,
  change,
  reason,
  highlight,
  read,
  close,
}: {
  id: string
  book: Volume
  part: Chapter[number]
  change: Change
  reason: ReactNode
  highlight: string | undefined
  read: (next: Reading) => void
  close: () => void
}) {
  const [compare, setCompare] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const { conceptId, base, before, after, previewId } = change
  const anchor = change.anchor?.trim()
  const narrow = anchor && part.rule.trim() !== anchor && part.rule.includes(anchor)
  useEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [])
  async function apply(checkOnly = false) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!checkOnly) {
        try {
          await command('apply', { id, concept: conceptId, base, previewId })
        } catch {
          const latest = await command<Result>('review', { id })
          if (
            !latest.changes.some(
              (c) =>
                c.conceptId === conceptId && c.state === 'applied' && c.previewId === previewId,
            )
          )
            throw new Error()
        }
      }
      const chapter = await command<Chapter>('book', { lesson: book.id })
      const initial = chapter.findIndex((s) => s.id === conceptId)
      const passage = chapter[initial]
      if (!passage) throw new Error()
      if (passage.version !== base + 1 || passage.explanation !== after) {
        if (checkOnly) return read({ book, chapter, initial })
        throw new Error()
      }
      read({
        book,
        chapter,
        initial,
        recent: change,
      })
    } catch {
      setError('채점 결과는 저장됐어요. 바뀐 설명이 교재에 들어갔는지 확인하지 못했어요.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="comparison sheet">
      <h1 ref={heading} tabIndex={-1}>
        {part.title}
      </h1>
      <p>{reason}</p>
      <div className="pair">
        <article>
          <h2>바뀐 설명</h2>
          <Revision before={before} after={after!} highlight={highlight} />
          <p className="authorship">
            {change.method === 'model'
              ? ('cloudWritten' in change && change.cloudWritten ? 'Ollama Cloud' : '로컬 AI') +
                '가 썼어요. 원문과 비교해 주세요.'
              : '원문 규칙으로 만든 설명이에요.'}
          </p>
        </article>
        <button
          className="text-action"
          aria-expanded={compare}
          onClick={() => setCompare(!compare)}
        >
          지금 설명과 비교
          {compare ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>
        <article>
          <h2>지금 설명</h2>
          <Prose text={before} />
        </article>
      </div>
      <div className="kept">
        <p>원문 근거 · {part.source.location}</p>
        {anchor && anchor !== part.rule.trim() && <SourceQuote text={anchor} />}
        {part.rule !== before &&
          (narrow ? (
            <details>
              <summary>원문 전체 보기</summary>
              <Prose text={part.rule} />
            </details>
          ) : (
            <Prose text={part.rule} />
          ))}
      </div>
      {error && (
        <p role="alert" className="notice">
          <TriangleAlert size={18} /> {error}
        </p>
      )}
      <footer>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => (error ? apply(true) : close())}
        >
          {error ? '교재 상태 확인' : '지금은 두기'}
        </button>
        <button className="primary" disabled={busy} onClick={() => apply()}>
          {busy ? '저장 확인 중…' : error ? '다시 저장' : '교재에 넣기'}
        </button>
      </footer>
    </section>
  )
}
