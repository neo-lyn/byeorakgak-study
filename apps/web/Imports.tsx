import { useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react'
import { TriangleAlert, ArrowLeft } from 'lucide-react'
import { sectionsOf, maxSections } from '../../core/outline.ts'
import type { ImportJob } from '../../adapters/imports.ts'
import { useImportSession, type Overview } from './import/useImportSession.ts'
import { command, isDemo, type Shelf } from './client.ts'
import { ScreenTools } from './Shell.tsx'
import type { Approval } from './Plan.tsx'
import { blank, message, questionFixes, type useImportDraft, type Upload } from './import/draft.ts'
import { Source } from './import/Source.tsx'
import { Questions } from './import/Questions.tsx'
import { Method } from './import/Method.tsx'
import { Jobs } from './import/Jobs.tsx'
import './imports.css'

type Props = {
  tabs: BroadcastChannel | null
  home: () => void
  open: (id: string) => void
  draft: ReturnType<typeof useImportDraft>
}

export function Imports({ tabs, home, open, draft }: Props) {
  const { form, update, dirty } = draft
  const { shelf, masked, resume, overview, setOverview, recent, error, setError, active, refresh } =
    useImportSession(tabs)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const alert = useRef<HTMLDivElement>(null)
  const length = Array.from(form.text).length
  const parts = useMemo(
    () => (length <= 40000 ? sectionsOf(form) : []),
    [length, form.name, form.text],
  )
  const limit =
    length > 40000
      ? '원문을 4만 자 이하로 나눠 주세요.'
      : parts.length > maxSections
        ? '한 번에 30절까지 만들 수 있어요. 원문을 나눠 주세요.'
        : ''
  const jobs = overview?.jobs ?? []
  const running = jobs.some((j) => j.state === 'running')
  useEffect(() => {
    if (error) alert.current?.focus()
  }, [error])
  useEffect(() => {
    if (masked) setReading(false)
  }, [masked])
  const provider = form.provider ?? (overview?.local.configured ? 'local' : 'direct')
  const questionParts = limit ? [] : parts
  const fixes = useMemo(
    () => questionFixes(form.workbook, questionParts, provider),
    [form.workbook, questionParts, provider],
  )
  const lastMove = useRef(form.undoMove)
  const returnToPaste = useRef(false)
  function editPaste() {
    if (!form.manual) document.getElementById('question-paste')?.focus()
    else {
      returnToPaste.current = true
      update({ manual: false })
    }
  }
  useLayoutEffect(() => {
    if (!form.manual && returnToPaste.current) {
      returnToPaste.current = false
      document.getElementById('question-paste')?.focus()
    }
  }, [form.manual])
  useLayoutEffect(() => {
    const previous = lastMove.current
    lastMove.current = form.undoMove
    if (form.undoMove && form.undoMove !== previous)
      document.getElementById('added-questions')?.focus()
    else if (previous && previous.workbook === form.workbook && previous.text === form.text)
      document.getElementById('move-questions')?.focus()
  }, [form.undoMove, form.workbook, form.text])
  async function submit(approval?: Approval | { confirmed: true; confirmedRequests: number }) {
    if (busy || reading || !active.current || !overview) return
    setBusy(true)
    setError('')
    const { name, course, chapter, text, workbook } = form
    const upload: Upload = { name, course, chapter, text, workbook }
    try {
      if (provider === 'direct') {
        const { lesson } = await command<{ lesson: string }>('importDirect', upload)
        const rows = await command<Shelf>('library')
        if (!rows.some((b) => b.id === lesson))
          throw Error('서재에서 교재를 찾지 못했어요. 입력을 확인해 주세요.')
        update(blank)
        if (active.current) open(lesson)
      } else {
        if ((provider === 'chatgpt' || provider === 'ollama') && !approval) return
        const saved = await command<ImportJob>(
          approval ? ('confirmed' in approval ? 'cloudImport' : 'planImport') : 'import',
          approval ? { ...approval, form: upload } : upload,
        )
        const result = await command<Overview>('imports')
        if (!result.jobs.some((j) => j.id === saved.id))
          throw Error('저장한 작업을 찾지 못했어요. 작업 목록을 확인해 주세요.')
        update(blank)
        if (!active.current) return
        setOverview(result)
        refresh(saved.id)
        heading.current?.focus()
        window.scrollTo(0, 0)
      }
    } catch (e) {
      if (active.current) {
        setError(message(e))
        refresh()
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="imports sheet">
      <ScreenTools>
        <button className="link" onClick={home}>
          <ArrowLeft size={16} />
          서재로 돌아가기
        </button>
      </ScreenTools>
      <h1 tabIndex={-1} ref={heading}>
        {masked === 'exam' ? '풀이 중에는 입력한 자료를 가려요' : '자료 가져오기'}
      </h1>
      {error && (
        <div className="import-warning" ref={alert} tabIndex={-1} role="alert">
          <TriangleAlert size={18} />
          {error}
          {!masked && (
            <button
              className="link"
              onClick={() => {
                setError('')
                refresh()
              }}
            >
              상태 다시 확인
            </button>
          )}
        </div>
      )}
      {masked ? (
        <>
          <p>
            {masked === 'exam'
              ? '풀이를 마치면 작성하던 자료를 이어서 편집할 수 있어요.'
              : '다시 연결하면 작성하던 자료를 이어서 편집할 수 있어요.'}
          </p>
          <button className="primary" onClick={resume}>
            {masked === 'exam' ? '입력 이어서 하기' : '다시 연결하기'}
          </button>
        </>
      ) : !shelf || !overview ? (
        !error && <p role="status">설정을 확인하고 있어요…</p>
      ) : (
        <>
          <p>
            {isDemo
              ? '체험판에서는 화학 예시 노트만 열려요. 개인 파일을 읽거나 교재를 저장하지 않아요.'
              : '원문과 문제는 이 기기에 저장해요. Ollama Cloud나 ChatGPT로 보낼 때는 교재마다 동의를 받아요.'}
          </p>
          <Jobs
            jobs={jobs}
            recent={recent}
            configured={overview.local.configured}
            busy={busy || reading}
            dirty={dirty}
            open={open}
            restore={(original) => update({ ...blank, ...original })}
            refresh={refresh}
            error={setError}
            setBusy={setBusy}
          />
          <form autoComplete="off" onSubmit={(e) => e.preventDefault()}>
            <fieldset disabled={busy}>
              <Source
                form={form}
                update={update}
                parts={parts}
                limit={limit}
                length={length}
                courses={[...new Set(shelf.map((b) => b.course))]}
                reading={reading}
                setReading={setReading}
                error={setError}
              />
              <Questions
                workbook={form.workbook}
                undoMove={form.undoMove}
                reading={reading}
                provider={provider}
                fixes={fixes}
                manual={form.manual}
                paste={form.paste}
                update={update}
                parts={questionParts}
              />
              <Method
                editPaste={editPaste}
                form={form}
                fixes={fixes}
                parts={parts}
                provider={provider}
                choose={(provider) => update({ provider })}
                local={overview.local}
                cloud={overview.cloud}
                running={running}
                busy={busy}
                limit={limit}
                length={length}
                reading={reading}
                onLocalChange={(local) => setOverview((prev) => prev && { ...prev, local })}
                submit={submit}
              />
            </fieldset>
          </form>
        </>
      )}
    </section>
  )
}
