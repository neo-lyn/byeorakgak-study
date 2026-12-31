import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { revisionAuthors } from '../../core/authorship.ts'
import { Molecules } from './Molecules.tsx'
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  Download,
  FileText,
  History as HistoryIcon,
  List,
  Quote,
  TriangleAlert,
  X,
} from 'lucide-react'
import { downloadMarkdown, ScreenTools } from './Shell.tsx'
import { TroubleMark } from './TroubleMark.tsx'
import { Prose } from './Prose.tsx'
import { Panel, Solutions } from './Panel.tsx'
import { command, type Volume, type History, type Chapter, type Change } from './client.ts'
import { Revision } from './Revision.tsx'
import { ReviewDate } from './ReviewDate.tsx'
import { Note, useProposals, type Start } from './reader/Notes.tsx'
import { usePosition } from './reader/usePosition.ts'
import './reader.css'

type Drawer = '원문' | '문제·해설' | '목차' | '풀이 기록'

// Direct sections can start with the same Markdown heading already printed by the reader.
function directText(section: Chapter[number], text: string) {
  const quote = section.source.quote.trim()
  const heading = /^#{1,6}[ \t]+([^\r\n]+)[\r\n]+/.exec(quote)
  if (!heading || heading[1]!.trim() !== section.title) return text
  return text.replace(quote, () => quote.slice(heading[0].length))
}

function VersionLabel({ section }: { section: Chapter[number] }) {
  if (section.version === 1) return null
  return (
    <small>
      {section.version}번째 설명
      {section.modelWritten && ' · ' + revisionAuthors([section]) + '가 씀'}
    </small>
  )
}

function Contents({
  chapter,
  current,
  jump,
}: {
  chapter: Chapter
  current: number
  jump: (index: number) => void
}) {
  const links = useRef<(HTMLButtonElement | null)[]>([])
  useEffect(() => {
    const button = links.current[current]
    const parent = button?.closest('.toc,.panel')
    if (!button || !parent) return
    const bounds = parent.getBoundingClientRect()
    const item = button.getBoundingClientRect()
    if (item.top < bounds.top + 56 || item.bottom > bounds.bottom)
      parent.scrollTop += item.top - bounds.top - bounds.height / 2
  }, [current])
  return (
    <nav className="contents" aria-label="개념 목록">
      {chapter.map((s, i) => (
        <button
          key={s.id}
          aria-current={i === current ? 'location' : undefined}
          ref={(node) => {
            links.current[i] = node
          }}
          onClick={() => jump(i)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              links.current[
                (i + (e.key === 'ArrowUp' ? -1 : 1) + chapter.length) % chapter.length
              ]?.focus()
            }
          }}
        >
          <b>{i + 1}.</b>
          <div>
            {s.title}
            <VersionLabel section={s} />
          </div>
          {s.trouble && <TroubleMark />}
        </button>
      ))}
    </nav>
  )
}

export function Reader({
  book,
  chapter: original,
  onJump,
  children,
  actions,
  showResult,
  start,
  recent,
  initial,
}: {
  book: Volume
  chapter: Chapter
  onJump: (concept: string) => void
  children?: ReactNode
  actions: (index: number) => ReactNode
  showResult: (id: string, comparison?: string) => void
  start: Start
  recent?: Change | undefined
  initial?: number | undefined
}) {
  const { chapter, refresh, offline, local } = useProposals(book.id, original)
  const { current, passages, jump, resume, dismiss } = usePosition(book, chapter, initial, !!recent)
  const [drawer, setDrawer] = useState<Drawer>()
  const [reference, setReference] = useState<HTMLButtonElement>()
  const back = useRef<HTMLButtonElement>(null)
  const [source, setSource] = useState(0)
  const [error, setError] = useState('')
  const [width, setWidth] = useState(window.innerWidth)
  const trigger = useRef<HTMLElement | null>(null)
  const section = chapter[source]!
  const direct = book.provider.startsWith('원문')
  const authors = revisionAuthors(chapter)
  const provider = direct
    ? authors
      ? '원문에 ' + authors + ' 설명을 더함'
      : '원문 그대로'
    : book.provider === '예시'
      ? '예시'
      : book.provider + '가 씀'
  function open(name: Drawer, index = current) {
    setReference(undefined)
    if (!drawer || !(document.activeElement as HTMLElement)?.closest('.panel'))
      trigger.current = document.activeElement as HTMLElement
    setSource(index)
    setDrawer(name)
  }
  function close() {
    setReference(undefined)
    setDrawer(undefined)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  useLayoutEffect(() => {
    if (!reference) return
    back.current?.focus({ preventScroll: true })
    back.current?.closest('.panel')?.scrollTo(0, 0)
  }, [reference])
  useEffect(() => {
    function resize() {
      setWidth(window.innerWidth)
      if (window.innerWidth >= 1200 && drawer === '목차') close()
    }
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]:not(.panel)'))
        return
      if (e.key === 'Escape' && drawer) {
        e.preventDefault()
        close()
      } else if (e.ctrlKey && e.code === 'Backslash') {
        e.preventDefault()
        if (drawer === '원문' || reference) close()
        else open('원문')
      } else if (
        !drawer &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.key === '[' || e.key === ']')
      ) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest('input,textarea,select,[role="textbox"]'))
        )
          return
        e.preventDefault()
        jump(current + (e.key === '[' ? -1 : 1))
      }
    }
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', key)
    }
  }, [current, drawer, reference])
  async function download() {
    try {
      await downloadMarkdown(book)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '교재를 내려받지 못했어요.')
    }
  }
  const contents = (
    <Contents
      chapter={chapter}
      current={current}
      jump={(i) => {
        setDrawer(undefined)
        if (initial === i) jump(i)
        else onJump(chapter[i]!.id)
      }}
    />
  )
  return (
    <div className="reader">
      <ScreenTools>
        {width < 1200 && (
          <button className="icon" onClick={() => open('목차')} aria-label="목차">
            <List size={20} />
          </button>
        )}
        <span className="book-title">{book.chapter}</span>
        <button
          className="book-tool"
          aria-label="문제·해설"
          title="문제·해설"
          onClick={() => open('문제·해설')}
        >
          <BookOpenText size={19} />
          <span>문제·해설</span>
        </button>
        <button
          className="book-tool"
          aria-label="풀이 기록"
          title="풀이 기록"
          onClick={() => open('풀이 기록')}
        >
          <HistoryIcon size={19} />
          <span>풀이 기록</span>
        </button>
        {children}
      </ScreenTools>
      {error && (
        <p className="warning" role="alert">
          <TriangleAlert size={16} /> {error}
        </p>
      )}
      {offline && (
        <p className="warning" role="alert">
          <TriangleAlert size={16} /> 설명 준비 상태를 확인하지 못했어요.{' '}
          <button className="text-action" onClick={() => refresh().catch(() => {})}>
            다시 확인
          </button>
        </p>
      )}
      <div className="reading-area">
        {width >= 1200 && (
          <aside className="toc">
            <strong>
              목차{' '}
              <span>
                {current + 1} / {chapter.length}
              </span>
            </strong>
            {contents}
          </aside>
        )}
        <article className="chapter">
          <div className="book-heading">
            <h1>{book.chapter}</h1>
            <div className="book-facts">
              <span>{book.course}</span>
              <span>{provider}</span>
              <span>개념 {chapter.length}개</span>
            </div>
            <button
              className="icon"
              title="교재 내려받기"
              aria-label="교재 내려받기"
              onClick={download}
            >
              <Download size={18} />
            </button>
          </div>
          {chapter.map((s, i) => {
            const changed = recent?.conceptId === s.id && recent.after === s.explanation
            const explanation = direct ? directText(s, s.explanation) : s.explanation
            return (
              <section
                key={s.id}
                className={
                  'passage' + (current === i ? ' current' : '') + (changed ? ' changed' : '')
                }
                ref={(node) => {
                  passages.current[i] = node
                }}
              >
                {resume === i && (
                  <div className="resume-line">
                    <span>지난번에 읽던 곳이에요</span>
                    <button
                      className="text-action"
                      onClick={() => {
                        dismiss()
                        jump(0)
                        window.scrollTo(0, 0)
                      }}
                    >
                      처음부터 보기
                    </button>
                    <button className="icon" aria-label="읽던 곳 안내 닫기" onClick={dismiss}>
                      <X size={16} />
                    </button>
                  </div>
                )}
                <h2 tabIndex={-1}>
                  {i + 1}. {s.title}
                  <VersionLabel section={s} />
                </h2>
                {s.trouble && (
                  <>
                    <TroubleMark size={22} />
                    <Note
                      section={s}
                      trouble={s.trouble}
                      start={start}
                      compare={showResult}
                      refresh={refresh}
                      local={local}
                    />
                  </>
                )}
                <div className="passage-body">
                  {book.id === 'chemistry' && <Molecules reaction="water" after={!!s.trouble} />}
                  {s.needsReview && (
                    <p role="alert" className="warning">
                      <TriangleAlert size={16} /> 이 설명의 근거를 다시 확인해 주세요.
                    </p>
                  )}
                  {changed ? (
                    <Revision
                      before={direct ? directText(s, recent.before) : recent.before}
                      after={explanation}
                      inBook
                    />
                  ) : (
                    <Prose text={explanation} />
                  )}
                  {!direct && (
                    <div className="rule">
                      <b>핵심</b>
                      <Prose text={s.rule} />
                    </div>
                  )}
                  <footer>
                    <button className="citation" onClick={() => open('원문', i)}>
                      <FileText size={15} />
                      {s.source.location}
                    </button>
                    {actions(i)}
                    <ReviewDate review={s.review} absolute />
                    {s.questionCount > 0 && (
                      <button
                        className="section-practice"
                        onClick={() => start('start', { lesson: book.id, concept: s.id })}
                      >
                        이 절 {s.questionCount}문항 직접 풀기
                        <ArrowRight size={16} aria-hidden="true" />
                      </button>
                    )}
                  </footer>
                </div>
              </section>
            )
          })}
        </article>
        {drawer && (
          <Panel
            title={reference ? '원문' : drawer}
            key={drawer === '원문' ? drawer + source : drawer}
            modal={drawer === '목차' || width < 1024}
            onClose={close}
          >
            {drawer === '문제·해설' && (
              <div hidden={!!reference}>
                <Solutions
                  lesson={book.id}
                  source={{
                    chapter,
                    showSource: (i, trigger) => {
                      setSource(i)
                      setReference(trigger)
                    },
                  }}
                />
              </div>
            )}
            {reference && (
              <button
                className="back-to-solution"
                ref={back}
                onClick={() => {
                  setReference(undefined)
                  requestAnimationFrame(() => {
                    reference.focus({ preventScroll: true })
                    reference.scrollIntoView({ block: 'center' })
                  })
                }}
              >
                <ArrowLeft size={16} aria-hidden="true" /> 해설로 돌아가기
              </button>
            )}
            {(drawer === '원문' || reference) && (
              <>
                <div className="panel-heading">
                  <Quote size={16} />
                  {section.title} · {section.source.location}
                </div>
                <blockquote>
                  <Prose text={section.source.quote} />
                </blockquote>
              </>
            )}
            {drawer === '풀이 기록' && <HistoryList lesson={book.id} choose={showResult} />}
            {drawer === '목차' && contents}
          </Panel>
        )}
      </div>
    </div>
  )
}

function HistoryList({ lesson, choose }: { lesson: string; choose: (id: string) => void }) {
  const [items, setItems] = useState<History>()
  const [error, setError] = useState('')
  useEffect(() => {
    command<History>('history', { lesson }).then(setItems, (e) => setError(e.message))
  }, [lesson])
  if (error) return <p role="alert">{error}</p>
  if (!items) return <p role="status">풀이 기록을 읽고 있어요.</p>
  if (!items.length) return <p>아직 마친 풀이가 없어요.</p>
  const kinds = { all: '전체 풀이', retake: '틀린 문제 다시', case: '새 사례' }
  const date = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' })
  return (
    <div className="history-list">
      {items.map((item) => (
        <div key={item.id}>
          <div>
            <small>{item.at === null ? item.round + '회' : date.format(item.at)}</small>{' '}
            {item.reviewMode === 'transfer'
              ? '새 응용 문제'
              : item.reviewMode === 'repeat' && item.kind !== 'retake' && item.section === null
                ? '기존 문제 복습'
                : item.section === null
                  ? kinds[item.kind]
                  : '‘' + item.section + '’만 풀기'}
            <p>
              {item.score
                ? item.score.denominator + '문항 중 ' + item.score.correct + '문항 맞힘'
                : item.state === 'ended'
                  ? '제출 없이 종료'
                  : '채점 보류'}
            </p>
          </div>
          <button className="text-action" onClick={() => choose(item.id)}>
            {item.state === 'ended' ? '해설 보기' : '결과 보기'}
          </button>
        </div>
      ))}
    </div>
  )
}
