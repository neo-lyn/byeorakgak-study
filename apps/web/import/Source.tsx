import { useEffect, useMemo, useRef, useState } from 'react'
import { FileUp, TriangleAlert } from 'lucide-react'
import { sectionLabel, type Part } from '../../../core/outline.ts'
import { moveProblem, splitNotes } from '../../../core/notes.ts'
import { collectionProblem, message, type Draft, type Pdf } from './draft.ts'
import { Problems } from './Questions.tsx'
import { isDemo, uploadPdf } from '../client.ts'

function pageText({ pages, from, to }: Pdf) {
  return '\f'.repeat(from - 1) + pages.slice(from - 1, to).join('\f')
}

export function validRange({ pages, from, to }: Pdf) {
  return (
    Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= pages.length
  )
}
async function readPdf(file: File, signal: AbortSignal) {
  if (file.size > 30 * 1024 * 1024) throw Error('PDF를 30 MiB 이하로 나눠 주세요.')
  const response = await uploadPdf(file, signal)
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(result.error || 'PDF를 읽지 못했어요. 다시 골라 주세요.')
  const pages: string[] = result.pages
  let remaining = 40000
  let to = 0
  for (const page of pages) {
    remaining -= [...page].length + (to ? 1 : 0)
    if (remaining < 0) break
    to++
  }
  return { pages, from: 1, to: Math.max(1, to), limited: to < pages.length }
}
async function readText(file: File) {
  if (!/\.(md|txt|markdown)$/i.test(file.name))
    throw Error('PDF, TXT, Markdown 파일을 골라 주세요.')
  const limit = '파일을 4만 자 이내로 나눠 주세요. 기존 입력은 유지돼요.'
  if (file.size > 160000) throw Error(limit)
  const buffer = await file.arrayBuffer()
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer)
  } catch {
    throw Error('UTF-8 텍스트인지 확인해 주세요. 기존 입력은 유지돼요.')
  }
  if ([...text].length > 40000) throw Error(limit)
  return text
}

// Textareas expose LF even when the file used CRLF. Retain the untouched prefix and suffix.
function editedText(raw: string, value: string) {
  if (!raw.includes('\r')) return value
  const before = raw.replace(/\r\n?/g, '\n')
  let start = 0
  while (start < before.length && before[start] === value[start]) start++
  let end = 0
  while (
    end < Math.min(before.length, value.length) - start &&
    before.at(-end - 1) === value.at(-end - 1)
  )
    end++
  function offset(index: number) {
    let pos = 0
    for (let i = 0; i < index; i++) pos += raw.startsWith('\r\n', pos) ? 2 : 1
    return pos
  }
  return (
    raw.slice(0, offset(start)) +
    value.slice(start, value.length - end) +
    raw.slice(offset(before.length - end))
  )
}
export function selectPart(text: string, part: Part) {
  const field = document.querySelector<HTMLTextAreaElement>('#lecture-text')
  const offset = (n: number) => text.slice(0, n).replace(/\r\n/g, '\n').length
  field?.focus()
  field?.setSelectionRange(offset(part.start), offset(part.end))
}
export function Source({
  form,
  update,
  courses,
  parts,
  limit,
  length,
  reading,
  setReading,
  error,
}: {
  form: Pick<Draft, 'name' | 'course' | 'chapter' | 'pdf' | 'text' | 'workbook'>
  update: (change: Partial<Draft>) => void
  courses: string[]
  parts: Part[]
  limit: string
  length: number
  reading: boolean
  setReading: (value: boolean) => void
  error: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const lecture = useRef<HTMLTextAreaElement>(null)
  const request = useRef<AbortController | null>(null)
  const [drag, setDrag] = useState(false)
  const [fileName, setFileName] = useState('')
  const { pdf, text, workbook } = form
  const notes = useMemo(() => {
    if (length > 40000) return null
    const parsed = splitNotes(text)
    return { ...parsed, problem: moveProblem(text, parsed) }
  }, [length, text])
  const problem = notes && (notes.problem || collectionProblem(workbook, notes.items))
  const empty = pdf?.pages.flatMap((s, i) => (s.trim() ? [] : [i + 1])) ?? []
  const within = pdf ? empty.filter((n) => n >= pdf.from && n <= pdf.to) : []
  useEffect(() => () => request.current?.abort(), [])
  async function load(file: File) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setFileName(file.name)
    setReading(true)
    error('')
    try {
      const pdf = /\.pdf$/i.test(file.name) ? await readPdf(file, controller.signal) : null
      const text = pdf ? pageText(pdf) : await readText(file)
      if (controller.signal.aborted) return
      const stem = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, 140)
      const chapter =
        !form.chapter || form.chapter === stem(form.name) ? stem(file.name) : form.chapter
      update({ name: file.name, text, pdf, chapter })
    } catch (e) {
      if (!controller.signal.aborted)
        error(
          e instanceof TypeError
            ? '파일을 읽지 못했어요. 연결을 확인하고 다시 골라 주세요.'
            : message(e),
        )
    } finally {
      if (request.current === controller) {
        request.current = null
        setReading(false)
      }
    }
  }
  function range(next: Pdf) {
    update({
      pdf: { ...next, limited: false },
      ...(validRange(next) ? { text: pageText(next) } : {}),
    })
  }
  return (
    <section
      className={'import-step' + (drag ? ' dragging' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDrag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDrag(false)
        if (input.current?.matches(':disabled')) return
        const files = e.dataTransfer.files
        if (files.length !== 1) error('한 번에 파일을 하나만 놓아 주세요.')
        else void load(files[0]!)
      }}
    >
      <h2>
        <span className="step-number">1</span> 자료
      </h2>
      <input
        type="file"
        disabled={isDemo}
        hidden
        ref={input}
        accept=".pdf,.txt,.md,.markdown"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (f) void load(f)
        }}
      />
      <button
        type="button"
        className="drop-file"
        disabled={reading}
        onClick={() => input.current?.click()}
      >
        <FileUp size={22} />
        <span>PDF, TXT, Markdown 파일을 놓거나 고르세요</span>
      </button>
      {reading && (
        <div className="import-row" role="status">
          <span>{fileName}에서 글자를 읽고 있어요…</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              request.current?.abort()
              request.current = null
              setReading(false)
            }}
          >
            읽기 취소
          </button>
        </div>
      )}
      {pdf?.locked && <small>문제를 옮겨서 쪽 범위를 바꿀 수 없어요.</small>}
      {pdf && !pdf.locked && (
        <div className="pdf-range">
          <strong>전체 {pdf.pages.length}쪽</strong>
          {empty.length > 0 && <p>글자가 없는 쪽은 {empty.join(', ')}쪽이에요.</p>}
          <div className="import-fields">
            <label>
              시작 쪽
              <input
                id="pdf-start"
                disabled={reading}
                type="number"
                min="1"
                max={pdf.pages.length}
                value={pdf.from || ''}
                onChange={(e) => range({ ...pdf, from: Number(e.target.value) })}
              />
            </label>
            <label>
              끝 쪽
              <input
                disabled={reading}
                type="number"
                min="1"
                max={pdf.pages.length}
                value={pdf.to || ''}
                onChange={(e) => range({ ...pdf, to: Number(e.target.value) })}
              />
            </label>
          </div>
          {pdf.limited && form.text === pageText(pdf) && (
            <p role="status">
              {length > 40000
                ? '첫 쪽이 4만 자를 넘어요. 원문에서 필요한 부분만 남겨 주세요.'
                : '4만 자를 넘어서 처음부터 ' + pdf.to + '쪽까지 골랐어요.'}
            </p>
          )}
          {!validRange(pdf) ? (
            <p className="import-warning">시작 쪽과 끝 쪽을 순서대로 입력해 주세요.</p>
          ) : (
            <>
              {within.length > 0 && (
                <p className="import-warning">
                  <TriangleAlert size={16} /> {within.join(', ')}쪽에는 글자가 없어요. 그림만 있는
                  쪽이면 내용을 직접 적어 주세요.
                </p>
              )}
              {form.text !== pageText(pdf) && (
                <small>쪽 범위를 바꾸면 수정한 글이 PDF 원문으로 바뀌어요.</small>
              )}
            </>
          )}
        </div>
      )}
      <label>
        강의 원문
        <textarea
          id="lecture-text"
          aria-describedby="source-count"
          ref={lecture}
          rows={6}
          disabled={reading}
          required
          value={form.text}
          placeholder="강의 내용을 붙여 넣으세요. 문제와 정답이 섞여 있으면 따로 옮길 수 있어요."
          onChange={(e) => update({ text: editedText(form.text, e.target.value) })}
        />
      </label>
      <div className="import-row source-count">
        <small>{form.name === '붙여넣기.txt' ? '' : form.name}</small>
        <small id="source-count">{length.toLocaleString('ko-KR')} / 40,000자</small>
      </div>
      {notes && notes.items.length > 0 && (
        <div className="import-row detected-questions">
          <small role="status" id="detected-count">
            문제 {notes.items.length}개가 섞여 있어요. 정답이 있는 문제는{' '}
            {notes.items.filter((q) => q.key).length}개예요.
          </small>
          {problem && (
            <p className="import-warning">
              <TriangleAlert size={16} /> {problem}
            </p>
          )}
          <button
            id="move-questions"
            aria-describedby="detected-count"
            className="secondary"
            type="button"
            disabled={reading || !!problem || !!(pdf && !validRange(pdf))}
            onClick={() =>
              update({
                text: notes.source,
                workbook: [...workbook, ...notes.items],
                pdf: pdf && { ...pdf, locked: true },
                undoMove: { text, workbook, pdf },
              })
            }
          >
            문제 {notes.items.length}개를 옮기기
          </button>
        </div>
      )}
      {notes && notes.problems.length > 0 && (
        <div>
          <small>확인이 필요한 줄은 강의 원문에 그대로 남아요.</small>
          <Problems problems={notes.problems} input={lecture} />
        </div>
      )}
      {limit ? (
        <p role="alert" className="import-warning">
          <TriangleAlert size={16} /> {limit}
        </p>
      ) : (
        parts.length > 0 && (
          <details className="outline" open={parts.some((p) => p.issue) || undefined}>
            <summary>{parts.length}개 절로 나눴어요 · 범위 확인</summary>
            <ol>
              {parts.map((p) => (
                <li key={p.ordinal}>
                  <button type="button" onClick={() => selectPart(form.text, p)}>
                    <strong>
                      {p.ordinal}절　{sectionLabel(p.title, p.text)}
                    </strong>
                    <small>
                      {p.location} · {[...p.text].length.toLocaleString('ko-KR')}자
                    </small>
                  </button>
                  {p.issue && (
                    <p className="import-warning">
                      <TriangleAlert size={16} /> {p.issue}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )
      )}
      <div className="import-fields">
        <label>
          과목
          <input
            id="import-course"
            list="course-names"
            maxLength={100}
            required
            value={form.course}
            onChange={(e) => update({ course: e.target.value })}
            placeholder="예) 고등학교 화학"
          />
        </label>
        <datalist id="course-names">
          {courses.map((course) => (
            <option key={course} value={course} />
          ))}
        </datalist>
        <label>
          단원
          <input
            id="import-chapter"
            maxLength={140}
            disabled={reading}
            required
            value={form.chapter}
            onChange={(e) => update({ chapter: e.target.value })}
            placeholder="예) 반응식과 분자 수"
          />
        </label>
      </div>
    </section>
  )
}
