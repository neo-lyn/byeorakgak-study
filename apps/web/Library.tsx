import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  Check,
  CircleQuestionMark,
  Download,
  Ellipsis,
  ListFilter,
  Search,
  Trash2,
  X,
  Plus,
  TriangleAlert,
} from 'lucide-react'
import { command, type Volume as Book } from './client.ts'
import { downloadMarkdown, Menu, ScreenTools } from './Shell.tsx'
import { Backup } from './Backup.tsx'
import { Confirm } from './Confirm.tsx'
import type { Route } from './route.ts'
import { ReviewDate, reviewLabel } from './ReviewDate.tsx'

export type Removal = { attempts: number; versions: number; draft: boolean }

export function hasTrouble(book: Book) {
  return !book.blocked && !book.draft && book.sections.some((section) => section.trouble)
}

function reviewPlan(books: Book[]) {
  const scheduled = books
    .flatMap((book) => {
      if (book.blocked || book.draft) return []
      return book.sections.flatMap((section) => {
        const { review } = section
        return review
          ? [
              {
                book,
                review,
                concept: section.id,
                fresh: section.freshCase === true,
                mode: section.freshCase ? '새 응용 문제' : '기존 문제 다시 풀기',
                label: reviewLabel(review) + ' / ' + section.title,
              },
            ]
          : []
      })
    })
    .sort((a, b) => a.review.days - b.review.days || (b.book.usedAt ?? 0) - (a.book.usedAt ?? 0))
  const due = scheduled.filter((s) => s.review.days <= 0)
  const byBook = new Map<Book, (typeof scheduled)[number] & { count: number }>()
  for (const entry of scheduled) {
    const first = byBook.get(entry.book)
    if (!first) byBook.set(entry.book, { ...entry, count: entry.review.days <= 0 ? 1 : 0 })
    else if (entry.review.days <= 0) first.count++
  }
  return { byBook, due }
}

type Due = ReturnType<typeof reviewPlan>['due'][number]
type Provider = 'cloud' | 'local'
type Step = { chapter: string; sentence: string; action: string } & (
  | { route: Route }
  | { due: Due }
)

function nextStep(books: Book[], due: Due | undefined): Step | undefined {
  const recent = books
    .slice()
    .sort((a, b) => (b.usedAt ?? b.place?.at ?? 0) - (a.usedAt ?? a.place?.at ?? 0))
  const draft = recent.find((b) => b.draft)
  if (draft?.draft) {
    const progress = draft.draftProgress
    const left = progress && progress.total - progress.answered
    return {
      chapter: draft.chapter,
      sentence: left ? left + '문항이 남았어요.' : '아직 답안을 제출하지 않았어요.',
      action: '이어서 풀기',
      route: { type: 'exam', id: draft.draft },
    }
  }
  const available = recent.filter((b) => !b.blocked)
  const changed = available.find((b) => b.latest && (b.pending ?? 0) > 0)
  if (changed?.latest)
    return {
      chapter: changed.chapter,
      sentence: '교재에 더할 설명이 준비됐어요.',
      action: '바뀐 설명 보기',
      route: { type: 'result', id: changed.pendingAttempt ?? changed.latest },
    }
  if (due)
    return {
      chapter: due.book.chapter,
      sentence: due.label,
      action: '이 절 복습하기',
      due,
    }
  for (const book of available) {
    const section = book.sections.find((s) => s.trouble)
    if (section)
      return {
        chapter: book.chapter,
        sentence: '헷갈린 개념  /  ' + section.title,
        action: '헷갈린 곳 다시 읽기',
        route: { type: 'book', lesson: book.id, concept: section.id },
      }
  }
  const last = available.filter((b) => b.place).sort((a, b) => b.place!.at - a.place!.at)[0]
  if (last?.place)
    return {
      chapter: last.chapter,
      sentence:
        last.sections.find((s) => s.id === last.place?.concept)?.title ??
        '읽던 곳이 저장돼 있어요.',
      action: '이어서 읽기',
      route: { type: 'book', lesson: last.id, concept: last.place.concept },
    }
  return undefined
}

function ConceptSummary({ book }: { book: Book }) {
  const count = book.sections.length
  const trouble = book.sections.filter((s) => s.trouble).length
  if (!trouble)
    return (
      <small>
        개념 {count}개, 문제 {book.questionCount}개
      </small>
    )
  return (
    <small className="trouble">
      <CircleQuestionMark size={16} aria-hidden="true" />
      <span>
        개념 {count}개 중 <strong>{trouble}개</strong>가 헷갈려요
      </span>
    </small>
  )
}

type ShelfFilters = { term: string; onlyTrouble: boolean }

export function Library({
  books,
  demo,
  filters,
  setFilters,
  go,
  start,
  remove,
}: {
  books: Book[]
  demo: () => void
  filters: ShelfFilters
  setFilters: (filters: ShelfFilters) => void
  go: (route: Route) => void
  start: (
    ...request:
      | ['startReview', { lesson: string; concept: string; fresh: boolean }]
      | [
          'generateReview',
          {
            lesson: string
            concept: string
            provider: Provider
            confirmed: true
            confirmedRequests: 3
          },
        ]
  ) => void
  remove: (lesson: string, announced: Removal) => void
}) {
  const { term, onlyTrouble } = filters
  const searchField = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<{ book: Book; summary: Removal }>()
  const request = useRef(0)
  const { byBook, due } = reviewPlan(books)
  const needsCases = due.some((entry) => !entry.fresh)
  const [providers, setProviders] = useState<Provider[]>([])
  const [generation, setGeneration] = useState<{
    lesson: string
    concept: string
    provider: Provider
  }>()
  const target = due.find(
    (entry) =>
      !entry.fresh && entry.book.id === generation?.lesson && entry.concept === generation.concept,
  )
  useEffect(() => {
    if (!needsCases) return
    let active = true
    command<{ configured: boolean; cloud?: boolean }>('localAI').then(
      (status) => {
        if (!active) return
        const available: Provider[] = []
        if (status.configured === true) available.push('local')
        if (status.cloud === true) available.push('cloud')
        setProviders(available)
      },
      () => {
        if (active) setProviders([])
      },
    )
    return () => {
      active = false
    }
  }, [needsCases])

  function review({ book, concept, fresh }: Due) {
    start('startReview', { lesson: book.id, concept, fresh })
  }

  function creationButtons(entry: Due, close?: () => void) {
    if (entry.fresh) return null
    return providers.map((provider) => (
      <button
        key={provider}
        className={close ? undefined : 'text-action'}
        onClick={() => {
          close?.()
          setGeneration({ lesson: entry.book.id, concept: entry.concept, provider })
        }}
      >
        {provider === 'local' ? '로컬 AI로' : 'Ollama Cloud로'} 새 문제 만들기
      </button>
    ))
  }
  const step = nextStep(books, due[0])
  // Clearing a query must not unmount the focused field when the shelf has shrunk.
  const [searchStarted, setSearchStarted] = useState(term.length > 0)
  const search = books.length >= 6 || searchStarted
  const troubleBooks = books.filter(hasTrouble)
  const filtering = troubleBooks.length > 0 && onlyTrouble
  const visible = filtering ? troubleBooks : books
  const rows = search
    ? visible.filter((b) =>
        (b.course + ' ' + b.chapter).toLowerCase().includes(term.trim().toLowerCase()),
      )
    : visible

  async function act(book: Book, action: 'export' | 'removalSummary') {
    const current = ++request.current
    setError('')
    try {
      const lesson = book.id
      if (action === 'removalSummary') {
        const summary = await command<Removal>(action, { lesson })
        if (current === request.current) setConfirm({ book, summary })
      } else {
        await downloadMarkdown(book)
      }
    } catch (e) {
      if (current === request.current)
        setError(e instanceof Error ? e.message : '교재를 다시 열어 주세요.')
    }
  }
  return (
    <div className="shelf">
      <ScreenTools>
        <button className="button add-book" onClick={() => go({ type: 'import' })}>
          <Plus size={18} />
          자료 가져오기
        </button>
      </ScreenTools>
      {step && (
        <div className="next-step">
          <div>
            <h1>{step.chapter}</h1>
            <p>{step.sentence}</p>
            {'due' in step && <small id="review-mode">{step.due.mode}</small>}
          </div>
          <div className="step-actions">
            <button
              className="button"
              aria-describedby={'due' in step ? 'review-mode' : undefined}
              onClick={() => {
                if ('route' in step) go(step.route)
                else review(step.due)
              }}
            >
              {step.action}
            </button>
            {'due' in step && creationButtons(step.due)}
          </div>
        </div>
      )}
      {due.length > 1 && (
        <details className="review-order">
          <summary>
            <CalendarDays size={18} aria-hidden="true" />
            <span>복습할 절 {due.length}개</span>
            <ChevronDown size={17} aria-hidden="true" />
          </summary>
          <ol>
            {due.map((entry) => (
              <li key={entry.book.id + '/' + entry.concept}>
                <button className="review-start" onClick={() => review(entry)}>
                  <span>{entry.label}</span>
                  <small>
                    {entry.book.course} · {entry.book.chapter} · {entry.mode}
                  </small>
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
                {creationButtons(entry)}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="shelf-head">
        <div>
          {step ? <h2>내 서재</h2> : <h1>내 서재</h1>}
          <small aria-live="polite">{rows.length}권</small>
        </div>
        {troubleBooks.length > 0 && (
          <button
            className="button quiet trouble-toggle"
            aria-pressed={filtering}
            onClick={() => setFilters({ term, onlyTrouble: !filtering })}
          >
            {filtering ? (
              <Check size={17} aria-hidden="true" />
            ) : (
              <ListFilter size={17} aria-hidden="true" />
            )}
            헷갈린 교재만
          </button>
        )}
        {search && (
          <div className="shelf-search">
            <Search size={17} aria-hidden="true" />
            <input
              ref={searchField}
              onFocus={() => setSearchStarted(true)}
              className="field"
              type="search"
              aria-label="과목 또는 단원 검색"
              placeholder="과목 또는 단원 검색"
              autoComplete="off"
              value={term}
              onChange={(e) => setFilters({ term: e.target.value, onlyTrouble: filtering })}
            />
            {term && (
              <button
                className="icon"
                aria-label="검색어 지우기"
                onClick={() => {
                  searchField.current?.focus()
                  setFilters({ term: '', onlyTrouble: filtering })
                }}
              >
                <X size={17} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
      {error && (
        <p className="warning" role="alert">
          <TriangleAlert size={16} /> {error}
        </p>
      )}
      {!rows.length && (
        <div className="empty-shelf">
          <p role="status">
            {filtering
              ? '검색한 교재 중 헷갈린 개념이 있는 교재가 없어요.'
              : '일치하는 교재가 없어요.'}
          </p>
          <button
            className="link"
            onClick={() => {
              searchField.current?.focus()
              setFilters({ term: '', onlyTrouble: false })
            }}
          >
            전체 교재 보기
          </button>
        </div>
      )}
      <div className="sheet">
        {rows.map((b, i) => {
          const next = byBook.get(b)
          return (
            <div key={b.id} className="shelf-row" role="group" aria-label={b.chapter}>
              <button
                className="volume"
                onClick={() =>
                  go(b.draft ? { type: 'exam', id: b.draft } : { type: 'book', lesson: b.id })
                }
              >
                <span className="book-number" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="title">
                  <strong>{b.chapter}</strong>
                  <small className="book-facts">
                    <span>{b.course}</span>
                    <span>{b.provider}</span>
                    {next && (
                      <span>
                        <ReviewDate review={next.review} />
                        {next.count > 1 && ' 외 ' + (next.count - 1) + '개'}
                      </span>
                    )}
                  </small>
                </span>
                {!b.blocked && !b.draft && <ConceptSummary book={b} />}
                <small className="score">
                  {b.draft
                    ? '풀이 중'
                    : b.blocked
                      ? '같은 자료로 풀이 중'
                      : b.score
                        ? b.score.denominator + '문항 중 ' + b.score.correct + '문항 맞힘'
                        : b.questionCount
                          ? '아직 풀지 않음'
                          : '읽기 전용'}
                </small>
              </button>
              <Menu label="교재 메뉴" icon={<Ellipsis />}>
                {(close) => (
                  <>
                    {!!next?.count && (
                      <>
                        <button
                          onClick={() => {
                            close()
                            review(next)
                          }}
                        >
                          <CalendarDays size={17} aria-hidden="true" />
                          <span>
                            {next.label}
                            <br />
                            {next.mode}
                          </span>
                        </button>
                        {creationButtons(next, close)}
                      </>
                    )}
                    <button
                      disabled={b.blocked || !!b.draft}
                      onClick={() => {
                        close()
                        void act(b, 'export')
                      }}
                    >
                      <Download size={17} aria-hidden="true" /> Markdown으로 내려받기
                    </button>
                    <button
                      onClick={() => {
                        close()
                        void act(b, 'removalSummary')
                      }}
                    >
                      <Trash2 size={17} aria-hidden="true" /> 삭제
                    </button>
                  </>
                )}
              </Menu>
            </div>
          )
        })}
      </div>
      {!books.some((book) => book.id === 'chemistry') && (
        <button className="link" onClick={demo}>
          화학 예시 열기
        </button>
      )}
      <Backup />
      {target && generation && (
        <Confirm
          title="새 응용 문제를 만들어 볼까요?"
          accept="만들기"
          no={() => setGeneration(undefined)}
          yes={() => {
            setGeneration(undefined)
            start('generateReview', { ...generation, confirmed: true, confirmedRequests: 3 })
          }}
        >
          <p>
            「{target.book.chapter}」 {target.label}
          </p>
          <p>
            {generation.provider === 'cloud'
              ? 'Ollama Cloud의 DeepSeek V4.1 Flash에'
              : '이 기기의 로컬 AI에'}{' '}
            이 절의 원문과 이전 문항의 질문 문장, 이번에 AI가 만든 응답만 보내요.
          </p>
          <p>이전 보기와 정답표, 학습 기록은 보내지 않아요.</p>
          <p>
            출제와 검토에 최대 3회 요청해요.
            {generation.provider === 'cloud' && ' 비용이 발생할 수 있어요.'}
          </p>
        </Confirm>
      )}
      {confirm && (
        <Confirm
          title="교재를 삭제할까요?"
          accept="삭제"
          no={() => setConfirm(undefined)}
          yes={() => {
            setConfirm(undefined)
            remove(confirm.book.id, confirm.summary)
          }}
        >
          <p>
            「{confirm.book.chapter}」의 풀이 기록 {confirm.summary.attempts}회와 교재 버전{' '}
            {confirm.summary.versions}개가 사라져요.
          </p>
          {confirm.summary.draft && <p>풀이 중인 답안도 사라져요.</p>}
          <p>삭제하면 되돌릴 수 없어요.</p>
        </Confirm>
      )}
    </div>
  )
}
