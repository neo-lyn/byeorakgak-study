import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { Question } from '../../core/assessment.ts'
import {
  command,
  type Shelf,
  type Volume,
  type Chapter,
  type Reading,
  type Draft,
  type Result,
  type History,
} from './client.ts'
import { address, parseRoute, type Route } from './route.ts'
import { Shell } from './Shell.tsx'
import { hasTrouble, Library, type Removal } from './Library.tsx'
import { Welcome } from './Welcome.tsx'
import { Imports } from './Imports.tsx'
import { useImportDraft } from './import/draft.ts'
import { Exam } from './Exam.tsx'
import { Reader } from './Reader.tsx'
import { Review } from './Review.tsx'
import { Confirm } from './Confirm.tsx'
import { Explanations } from './Panel.tsx'
import { RestoreDialog } from './RestoreDialog.tsx'

const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('bg.activity.v1')
type Screen =
  | { type: 'library'; shelf: Shelf; message?: string }
  | { type: 'import' }
  | { type: 'blocked'; lesson: string; draft: string }
  | { type: 'read'; data: Reading }
  | { type: 'exam'; draft: Draft }
  | { type: 'result'; book: Volume; chapter: Chapter; data: Result; comparison?: string }
  | { type: 'ended'; id: string; book: Volume; items: Question[] }

function routeOf(screen: Screen): Route {
  switch (screen.type) {
    case 'read': {
      const { book, chapter, initial } = screen.data
      const concept = initial === undefined ? undefined : chapter[initial]?.id
      return { type: 'book', lesson: book.id, ...(concept ? { concept } : {}) }
    }
    case 'blocked':
      return { type: 'book', lesson: screen.lesson }
    case 'exam':
      return { type: 'exam', id: screen.draft.id }
    case 'result':
      return { type: 'result', id: screen.data.id }
    case 'ended':
      return { type: 'result', id: screen.id }
    default:
      return { type: screen.type }
  }
}

function title(screen: Screen) {
  switch (screen.type) {
    case 'read':
      return screen.data.book.chapter
    case 'exam':
    case 'blocked':
      return '풀이 중'
    case 'result':
      return '풀이 결과'
    case 'ended':
      return '채점 없이 해설 보기'
    case 'import':
      return '자료 가져오기'
    case 'library':
      return '내 서재'
  }
}

function blocked(book: Volume, shelf: Shelf): Screen {
  const drafts = shelf.filter((b) => b.draft)
  const draft = book.draft ?? (drafts.length === 1 ? drafts[0]?.draft : null)
  return draft
    ? { type: 'blocked', lesson: book.id, draft }
    : {
        type: 'library',
        shelf,
        message: '같은 자료로 풀이 중이에요. 서재에서 진행 중인 풀이를 마쳐 주세요.',
      }
}

async function load(route: Route): Promise<Screen> {
  if (route.type === 'import') return { type: 'import' }
  const shelf = await command<Shelf>('library')
  if (route.type === 'library') return { type: 'library', shelf }
  if (route.type === 'book') {
    const book = shelf.find((b) => b.id === route.lesson)
    if (!book) return { type: 'library', shelf }
    if (book.blocked || book.draft) return blocked(book, shelf)
    const chapter = await command<Chapter>('book', { lesson: book.id })
    const index = chapter.findIndex((s) => s.id === route.concept)
    if (route.concept && index < 0) return { type: 'library', shelf }
    return { type: 'read', data: { book, chapter, ...(index >= 0 ? { initial: index } : {}) } }
  }
  const id = route.id
  const active = shelf.find((b) => b.draft === id)
  if (active && route.type === 'result') return blocked(active, shelf)
  if (route.type === 'exam' && active) {
    try {
      return { type: 'exam', draft: await command<Draft>('resume', { id }) }
    } catch (error) {
      if ((await command<Shelf>('library')).some((b) => b.draft === id)) throw error
      return load({ type: 'result', id })
    }
  }
  const unavailable = {
    type: 'library',
    shelf,
    message: '풀이 결과를 열 수 없어요. 교재에서 풀이 기록을 확인해 주세요.',
  } as const
  try {
    const data = await command<Result>('review', { id }).catch(() => null)
    if (data) {
      const book = shelf.find((b) => b.id === data.lesson)
      if (!book) return unavailable
      if (book.blocked || book.draft) return blocked(book, shelf)
      return {
        type: 'result',
        book,
        data,
        chapter: await command<Chapter>('book', { lesson: book.id }),
      }
    }
    // Ungraded attempts have no report. Look up the lesson only for a verified ended attempt.
    const items = await command<Question[]>('ended', { id })
    for (const book of shelf) {
      if (book.blocked || book.draft) continue
      const history = await command<History>('history', { lesson: book.id })
      if (history.some((h) => h.id === id && h.state === 'ended'))
        return { type: 'ended', id, book, items }
    }
  } catch (error) {
    // With protected history the server cannot identify the lesson for an old result.
    if (
      error instanceof Error &&
      error.message === '진행 중인 풀이를 먼저 제출하거나 종료해 주세요.'
    ) {
      const drafts = shelf.filter((b) => b.draft)
      if (drafts.length === 1) return blocked(drafts[0]!, shelf)
      return { type: 'library', shelf, message: '서재에서 진행 중인 풀이를 마쳐 주세요.' }
    }
    return unavailable
  }
  return unavailable
}

export function App() {
  const importDraft = useImportDraft()
  // Keep search within this tab's current session. Neither the URL nor storage gets the query.
  const [filters, setFilters] = useState({ term: '', onlyTrouble: false })
  const [screen, setScreen] = useState<Screen>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'start' | number>()
  const serial = useRef(0)
  const [generation, setGeneration] = useState<AbortController>()
  async function run(
    action: () => Promise<Screen>,
    mode: 'push' | 'replace' = 'push',
    clear = false,
  ) {
    generation?.abort()
    setGeneration(undefined)
    const current = ++serial.current
    const initialHash = location.hash
    setBusy(true)
    setError('')
    setConfirm(undefined)
    if (clear || screen?.type === 'exam') {
      setScreen(undefined)
      document.title = '벼락각'
    }
    try {
      const next = await action()
      if (next.type === 'exam') tabs?.postMessage({ lesson: next.draft.lesson })
      // The address can change before hashchange starts the next navigation.
      if (current !== serial.current || location.hash !== initialHash) return
      const hash = address(routeOf(next))
      if (mode === 'replace' || location.hash === hash) history.replaceState(null, '', hash)
      else history.pushState(null, '', hash)
      document.title = title(next) + ' · 벼락각'
      if (next.type === 'library') {
        if (!next.shelf.length) setFilters({ term: '', onlyTrouble: false })
        else if (!next.shelf.some(hasTrouble))
          setFilters((current) =>
            current.onlyTrouble ? { ...current, onlyTrouble: false } : current,
          )
      }
      setScreen(next)
      window.scrollTo(0, 0)
      document.getElementById('content')?.focus({ preventScroll: true })
    } catch (e) {
      if (current === serial.current && location.hash === initialHash) {
        setScreen(undefined)
        setError(e instanceof Error ? e.message : '저장 상태를 확인하지 못했어요.')
      }
    } finally {
      if (current === serial.current) setBusy(false)
    }
  }
  function go(route: Route, mode: 'push' | 'replace' = 'push') {
    void run(() => load(route), mode, route.type === 'exam')
  }
  function home() {
    go({ type: 'library' })
  }
  function demo() {
    void run(async () => {
      const shelf = await command<Shelf>('demo')
      const example = shelf.find((book) => book.id === 'chemistry')
      if (!example) throw new Error('예시 교재를 확인하지 못했어요. 서재를 다시 열어 주세요.')
      return load({ type: 'book', lesson: example.id })
    })
  }
  function remove(lesson: string, announced: Removal) {
    void run(async () => {
      try {
        await command('removeLesson', { lesson, ...announced })
      } catch {
        // The write may have succeeded even when its response was lost.
      }
      const shelf = await command<Shelf>('library')
      return shelf.some((b) => b.id === lesson)
        ? {
            type: 'library',
            shelf,
            message: '교재가 서재에 남아 있어요. 삭제하려면 다시 시도해 주세요.',
          }
        : { type: 'library', shelf }
    }, 'replace')
  }
  function start(
    action: 'start' | 'startReview' | 'generateReview' | 'followUp' | 'retake',
    args: object,
  ) {
    void run(
      async () => {
        const request = action === 'generateReview' ? new AbortController() : undefined
        if (request) setGeneration(request)
        try {
          return { type: 'exam', draft: await command<Draft>(action, args, request?.signal) }
        } finally {
          if (request) setGeneration((active) => (active === request ? undefined : active))
        }
      },
      'push',
      true,
    )
  }
  function practice(id: string, concept: string) {
    start('followUp', { id, concept })
  }

  const navigate = useEffectEvent(() => go(parseRoute(location.hash), 'replace'))
  useEffect(() => {
    if (screen?.type !== 'library' || busy) return
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    function refresh() {
      if (!document.hidden && Date.now() >= midnight.getTime()) navigate()
    }
    const timer = window.setTimeout(refresh, midnight.getTime() - Date.now())
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [screen, busy])
  const check = useEffectEvent(async (event: Event) => {
    const route = parseRoute(location.hash)
    if (screen?.type === 'exam' || screen?.type === 'import') return
    const lesson =
      screen?.type === 'read'
        ? screen.data.book.id
        : screen?.type === 'ended' || screen?.type === 'result'
          ? screen.book.id
          : null
    if (event.type === 'message') {
      if (busy || lesson || screen?.type === 'library')
        void run(() => load({ type: 'library' }), 'replace', true)
      return
    }
    if (!lesson || busy) return
    const current = serial.current
    try {
      const shelf = await command<Shelf>('library')
      if (shelf.some((b) => b.id === lesson && !b.blocked && !b.draft)) return
    } catch {
      // Never retain a visible answer when draft protection cannot be checked.
    }
    if (serial.current === current && (route.type === 'book' || route.type === 'result'))
      void run(() => load({ type: 'library' }), 'replace', true)
  })
  useEffect(() => {
    navigate()
    window.addEventListener('hashchange', navigate)
    tabs?.addEventListener('message', check)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    return () => {
      window.removeEventListener('hashchange', navigate)
      tabs?.removeEventListener('message', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
    }
  }, [])

  function render() {
    if (error)
      return (
        <div role="alert" className="message">
          <TriangleAlert />
          <p>{error}</p>
          <button className="button" onClick={home}>
            서재 다시 열기
          </button>
        </div>
      )
    if (generation && busy)
      return (
        <div className="message">
          <p role="status">새 응용 문제를 만들고 정답과 근거를 검산하고 있어요.</p>
          <p>중단해도 이미 보낸 요청은 사용량에 포함될 수 있어요.</p>
          <button className="button quiet" onClick={home}>
            중단하고 서재로
          </button>
        </div>
      )
    if (!screen) return null
    const origin = serial.current
    if (screen.type === 'import')
      return (
        <Imports
          tabs={tabs}
          draft={importDraft}
          home={home}
          open={(lesson) => {
            setFilters({ term: '', onlyTrouble: false })
            go({ type: 'book', lesson })
          }}
        />
      )
    if (screen.type === 'library')
      return (
        <>
          {screen.message && (
            <p role="status" className="message">
              {screen.message}
            </p>
          )}
          {screen.shelf.length ? (
            <Library
              books={screen.shelf}
              demo={demo}
              go={go}
              start={start}
              remove={remove}
              filters={filters}
              setFilters={setFilters}
            />
          ) : (
            <Welcome add={() => go({ type: 'import' })} load={demo} />
          )}
        </>
      )
    if (screen.type === 'blocked')
      return (
        <div className="message">
          <p>풀이를 마치면 교재를 다시 열 수 있어요.</p>
          <button className="button" onClick={() => go({ type: 'exam', id: screen.draft })}>
            이어서 풀기
          </button>
        </div>
      )
    if (screen.type === 'exam')
      return (
        <Exam
          initial={screen.draft}
          home={home}
          review={(id) => {
            if (origin === serial.current) go({ type: 'result', id }, 'replace')
          }}
          ended={() => {
            if (origin === serial.current) go({ type: 'result', id: screen.draft.id }, 'replace')
          }}
        />
      )
    if (screen.type === 'result')
      return (
        <Review
          key={screen.data.id}
          {...screen}
          read={(data) => {
            if (!busy && origin === serial.current)
              void run(async () => ({ type: 'read', data }), data.recent ? 'replace' : 'push')
          }}
          practice={practice}
          retake={() => start('retake', { id: screen.data.id })}
          invalidate={() => {
            const { id } = screen.data
            const lesson = screen.book.id
            void run(
              async () => {
                try {
                  await command('invalidate', { id, reason: '사용자가 풀이 기록에서 제외했어요.' })
                } catch {
                  // A lost response can still mean the attempt was excluded.
                }
                const records = await command<History>('history', { lesson })
                if (records.some((record) => record.id === id))
                  throw new Error(
                    '이번 풀이가 기록에 남아 있어요. 풀이 기록에서 다시 시도해 주세요.',
                  )
                return load({ type: 'book', lesson })
              },
              'replace',
              true,
            )
          }}
          openBook={(concept) =>
            go({ type: 'book', lesson: screen.book.id, ...(concept ? { concept } : {}) })
          }
        />
      )
    if (screen.type === 'ended')
      return (
        <article className="review">
          <button
            className="text-action"
            onClick={() => go({ type: 'book', lesson: screen.book.id })}
          >
            교재로 돌아가기
          </button>
          <h1>채점 없이 해설 보기</h1>
          <Explanations questions={screen.items} />
        </article>
      )
    const { book, chapter, initial } = screen.data
    function launch() {
      start('start', { lesson: book.id })
    }
    function restore(index: number, target: number, explanation: string) {
      const { id, version } = chapter[index]!
      void run(async () => {
        try {
          await command('restore', { lesson: book.id, concept: id, base: version, target })
        } catch {
          // The transaction may have committed before the response was lost.
        }
        const updated = await command<Chapter>('book', { lesson: book.id })
        const saved = updated[index]
        if (
          saved?.id !== id ||
          saved.version !== version + 1 ||
          saved.restoredFrom !== target ||
          saved.explanation !== explanation ||
          saved.needsReview
        )
          throw new Error(
            '선택한 설명으로 복원됐는지 확인하지 못했어요. 교재를 다시 열어 최신 설명을 확인해 주세요.',
          )
        return { type: 'read', data: { book, chapter: updated, initial: index } }
      }, 'replace')
    }
    return (
      <>
        <Reader
          book={book}
          chapter={chapter}
          recent={screen.data.recent}
          initial={initial}
          key={
            address(routeOf(screen)) +
            '@' +
            (initial === undefined ? '' : chapter[initial]?.version)
          }
          onJump={(concept) => go({ type: 'book', lesson: book.id, concept })}
          start={start}
          showResult={(id, comparison) =>
            void run(async () => {
              const next = await load({ type: 'result', id })
              return next.type === 'result' && comparison ? { ...next, comparison } : next
            })
          }
          actions={(index) => (
            <div className="actions">
              {chapter[index]!.version > 1 ? (
                <button className="text-action restore" onClick={() => setConfirm(index)}>
                  이전 설명으로 되돌리기
                </button>
              ) : null}
            </div>
          )}
        >
          <button
            className="primary"
            disabled={!book.questionCount}
            onClick={() => setConfirm('start')}
          >
            풀어 보기
          </button>
        </Reader>
        {confirm === 'start' ? (
          <Confirm
            title="문제를 풀어 볼까요?"
            accept="시험 시작"
            yes={launch}
            no={() => setConfirm(undefined)}
          >
            총 {book.questionCount}문항이에요. 풀이 중에는 교재와 해설이 닫히고 답안은 자동
            저장돼요.
          </Confirm>
        ) : typeof confirm === 'number' ? (
          <RestoreDialog
            book={book}
            section={chapter[confirm]!}
            cancel={() => setConfirm(undefined)}
            restore={(target, explanation) => restore(confirm, target, explanation)}
          />
        ) : null}
      </>
    )
  }

  return (
    <Shell busy={busy} home={home}>
      {render()}
    </Shell>
  )
}
