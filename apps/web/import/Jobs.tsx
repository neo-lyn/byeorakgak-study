import { useEffect, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { ImportJob } from '../../../adapters/imports.ts'
import type { ImportService } from '../../local/imports.ts'
import { sectionsOf } from '../../../core/outline.ts'
import { command } from '../client.ts'
import { Usage } from '../Plan.tsx'
import { Confirm } from '../Confirm.tsx'
import { message, type Upload } from './draft.ts'
import { selectPart } from './Source.tsx'

const status = {
  cancelled: '취소됨',
  interrupted: '중단됨',
  running: '생성 중',
  failed: '실패',
  held: '확인 필요',
  ready: '완료',
}
type Action = {
  name: 'retryImport' | 'cancelImport' | 'removeImport' | 'importSource'
  job: ImportJob
  ordinal?: number
}
type Preview = ReturnType<ImportService['preview']>
export function Jobs({
  jobs,
  recent,
  configured,
  busy,
  dirty,
  open,
  restore,
  refresh,
  error,
  setBusy,
}: {
  jobs: ImportJob[]
  recent: string
  configured: boolean
  busy: boolean
  dirty: boolean
  open: (lesson: string) => void
  restore: (original: Upload) => void
  refresh: (id?: string) => void
  error: (message: string) => void
  setBusy: (value: boolean) => void
}) {
  const [confirm, setConfirm] = useState<Action>()
  const [preview, setPreview] = useState('')
  const [parts, show] = useState<Preview>([])
  const [focus, setFocus] = useState('')
  const active = useRef(true)
  const visible = jobs
    .filter((j) => !j.lesson || j.id === recent)
    .sort((a, b) => Number(b.id === recent) - Number(a.id === recent))
  const current = visible.find((j) => j.id === preview && !j.lesson)
  const running = jobs.some((j) => j.state === 'running')
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  useEffect(() => {
    if (!current) return
    let disposed = false
    command<Preview>('importPreview', { id: current.id })
      .then((result) => {
        if (!disposed) show(result)
      })
      .catch((e) => {
        if (!disposed) {
          setPreview('')
          error(message(e))
        }
      })
    return () => {
      disposed = true
    }
  }, [current?.id, current?.saved, error])
  useEffect(() => {
    if (focus && !busy && jobs.some((j) => j.id === focus && j.state !== 'running')) {
      document.getElementById('restore-' + focus)?.focus()
      setFocus('')
    }
  }, [focus, jobs, busy])
  async function act({ name, job, ordinal }: Action) {
    if (busy) return
    setConfirm(undefined)
    setBusy(true)
    error('')
    try {
      if (name === 'importSource') {
        const source = await command<Upload>(name, { id: job.id })
        if (!active.current) return
        restore(source)
        requestAnimationFrame(() => {
          const part = ordinal && sectionsOf(source)[ordinal - 1]
          if (part) selectPart(source.text, part)
          else document.getElementById('import-course')?.focus()
        })
      } else {
        await command(name, { id: job.id, attempt: job.attempt })
        if (name === 'cancelImport') setFocus(job.id)
        refresh(name === 'retryImport' ? job.id : undefined)
      }
    } catch (e) {
      if (active.current) {
        error(message(e))
        refresh()
      }
    } finally {
      setBusy(false)
    }
  }
  function reopen(job: ImportJob, ordinal?: number) {
    const action: Action = { name: 'importSource', job, ...(ordinal ? { ordinal } : {}) }
    if (dirty) setConfirm(action)
    else void act(action)
  }
  if (!visible.length) return null
  return (
    <section className="jobs">
      <h2>가져온 자료</h2>
      {visible.map((job) => {
        const retry = job.provider === 'local' && configured && job.state !== 'held' && !running
        const progress = job.message.replace(/^(\d+)절?\s*\/\s*(\d+)절/, '$1 / $2절')
        return (
          <article key={job.id}>
            <div className="import-row">
              <strong>
                {job.course} · {job.chapter}
                {job.provider === 'ollama' && ' · Ollama Cloud'}
              </strong>
              <small
                className={job.state === 'held' || job.state === 'failed' ? 'import-warning' : ''}
              >
                {(job.state === 'held' || job.state === 'failed') && <TriangleAlert size={16} />}{' '}
                {status[job.state]}
              </small>
            </div>
            <p role="status">
              {progress} {job.message.includes('ChatGPT') && <Usage />}
            </p>
            <div className="job-actions">
              {job.lesson ? (
                <button className="secondary" onClick={() => open(job.lesson!)}>
                  교재 열기
                </button>
              ) : job.state === 'running' ? (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => setConfirm({ name: 'cancelImport', job })}
                >
                  생성 취소
                </button>
              ) : (
                <>
                  {retry && (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => act({ name: 'retryImport', job })}
                    >
                      {job.saved ? '이어서 만들기' : '다시 만들기'}
                    </button>
                  )}
                  <button
                    className={retry ? 'link' : 'secondary'}
                    disabled={busy}
                    id={'restore-' + job.id}
                    onClick={() => reopen(job)}
                  >
                    원문 다시 열기
                  </button>
                </>
              )}
              {!job.lesson && job.saved > 0 && (
                <button
                  className="link"
                  aria-expanded={job.id === preview}
                  onClick={() => {
                    show([])
                    setPreview(job.id === preview ? '' : job.id)
                  }}
                >
                  {job.id === preview ? '미리보기 닫기' : '완성된 절 읽기'}
                </button>
              )}
              {!job.lesson && job.state !== 'running' && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => setConfirm({ name: 'removeImport', job })}
                >
                  지우기
                </button>
              )}
            </div>
            {current === job && (
              <div className="partial">
                <strong>AI가 쓴 설명이에요. 아직 완성되지 않은 교재예요.</strong>
                {parts.map((p) => (
                  <section key={p.ordinal}>
                    <h3>
                      {p.ordinal}절 · {p.title}
                    </h3>
                    <small>{p.location}</small>
                    <p>{p.explanation ?? p.issue ?? '아직 저장된 설명이 없어요.'}</p>
                    {job.state !== 'running' && (
                      <button
                        className="link"
                        disabled={busy}
                        onClick={() => reopen(job, p.ordinal)}
                      >
                        원문에서 보기
                      </button>
                    )}
                  </section>
                ))}
              </div>
            )}
          </article>
        )
      })}
      {confirm && (
        <Confirm
          {...(confirm.name === 'cancelImport'
            ? { title: '교재 만들기를 취소할까요?', accept: '취소 확정', cancel: '계속 만들기' }
            : confirm.name === 'removeImport'
              ? { title: '작업을 지울까요?', accept: '지우기 확정' }
              : { title: '작성하던 입력을 바꿀까요?', accept: '입력 바꾸기' })}
          no={() => setConfirm(undefined)}
          yes={() => act(confirm)}
        >
          {confirm.name === 'cancelImport'
            ? '작업을 취소해도 저장한 원문은 이 기기에 남아요.'
            : confirm.name === 'removeImport'
              ? confirm.job.chapter +
                ' 작업의 원문 1개와 문제, 저장한 설명 ' +
                confirm.job.saved +
                '개가 사라져요.'
              : '지금 입력한 자료와 문제를 지우고 저장한 원문을 열어요.'}
        </Confirm>
      )}
    </section>
  )
}
