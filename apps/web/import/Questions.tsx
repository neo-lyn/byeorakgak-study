import { choiceLabels } from '../../../core/choices.ts'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import type { Original } from '../../../core/build.ts'
import { assign, sectionLabel, type Part } from '../../../core/outline.ts'
import { parseWorkbook } from '../../../core/workbook.ts'
import { maxAIQuestions, maxDirectQuestions, type Notes } from '../../../core/notes.ts'
import { Confirm } from '../Confirm.tsx'
import { collectionProblem, type Draft, type Fix, type Provider } from './draft.ts'

const example = `1. 한 시간은 몇 분인가요?
① 15분 ② 30분 ③ 60분 ④ 90분
정답 ③

2. 오전 9시에 출발해 30분을 걸었어요. 도착한 시각은 언제인가요?
① 오전 9시
② 오전 9시 30분
③ 오전 10시
④ 오전 10시 30분
⑤ 오전 11시
정답 ②
해설: 오전 9시에 30분을 더하면 오전 9시 30분이에요.`

export function Problems({
  problems,
  input,
}: {
  problems: Notes['problems']
  input: RefObject<HTMLTextAreaElement | null>
}) {
  const [expanded, setExpanded] = useState<Notes['problems']>()
  function jump(line: number) {
    const field = input.current!
    const lines = field.value.split('\n')
    const start = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0)
    field.focus()
    field.setSelectionRange(start, start + lines[line - 1]!.length)
  }
  const visible = expanded === problems ? problems : problems.slice(0, 5)
  return (
    <>
      {visible.map(({ line, message }, i) => (
        <div key={i} className="import-warning">
          <TriangleAlert size={16} /> {message}{' '}
          <button className="link" type="button" onClick={() => jump(line)}>
            {line}번째 줄로 가기
          </button>
        </div>
      ))}
      {problems.length > visible.length && (
        <button className="link" type="button" onClick={() => setExpanded(problems)}>
          나머지 {problems.length - visible.length}개 더 보기
        </button>
      )}
    </>
  )
}

export function editQuestion(index: number, field: string) {
  const row = document.querySelector<HTMLDetailsElement>('#question-' + index)
  if (!row) return
  row.open = true
  row.querySelector<HTMLElement>('[name="' + field + '"]')?.focus()
}
function Editor({
  item,
  parts,
  change,
  remove,
}: {
  item: Original
  parts: Part[]
  change: (q: Original) => void
  remove: () => void
}) {
  const { key, section, note, options } = item
  const auto = assign(parts, { prompt: item.prompt })
  return (
    <div className="question-edit">
      <div className="import-fields">
        <label>
          원래 번호
          <input
            type="number"
            name="number"
            min="1"
            required
            value={item.number || ''}
            onChange={(e) => change({ ...item, number: Number(e.target.value) })}
          />
        </label>
        <label>
          정답표
          <select
            name="key"
            value={key ?? ''}
            onChange={(e) => {
              const { key, ...rest } = item
              const value = e.target.value as NonNullable<Original['key']>
              change(value ? { ...rest, key: value } : rest)
            }}
          >
            <option value="">없음</option>
            {choiceLabels.slice(0, options.length).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        문제 본문
        <textarea
          rows={2}
          name="prompt"
          required
          maxLength={2000}
          value={item.prompt}
          onChange={(e) => change({ ...item, prompt: e.target.value })}
        />
      </label>
      <div className="import-fields">
        {options.map((text, j) => (
          <label key={j}>
            보기 {choiceLabels[j]}
            <textarea
              rows={2}
              name={'option' + j}
              required
              maxLength={2000}
              value={text}
              onChange={(e) =>
                change({
                  ...item,
                  options: item.options.map((v, k) => (k === j ? e.target.value : v)),
                })
              }
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        className="link"
        onClick={() => {
          if (options.length === 4) change({ ...item, options: [...options, ''] })
          else {
            const { key, ...rest } = item
            change({
              ...rest,
              options: options.slice(0, 4),
              ...(key && key !== 'E' ? { key } : {}),
            })
          }
        }}
      >
        {options.length === 4 ? '다섯 번째 보기 추가' : '다섯 번째 보기 빼기'}
      </button>
      {parts.length > 1 && (
        <label>
          근거 절
          <select
            name="section"
            required
            value={section ?? (auto ? 'auto' : '')}
            onChange={(e) => {
              const { section, ...rest } = item
              const value = Number(e.target.value)
              change(value ? { ...rest, section: value } : rest)
            }}
          >
            {auto ? (
              <option value="auto">자동 · {auto}절</option>
            ) : (
              <option value="">근거 절을 골라 주세요</option>
            )}
            {parts.map((p) => (
              <option key={p.ordinal} value={p.ordinal}>
                {p.ordinal}절 · {sectionLabel(p.title, p.text)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        해설
        <textarea
          name="note"
          rows={2}
          maxLength={4000}
          value={note ?? ''}
          onChange={(e) => {
            const { note, ...rest } = item
            change(e.target.value ? { ...rest, note: e.target.value } : rest)
          }}
        />
      </label>
      <button type="button" className="link" onClick={remove}>
        이 문항 빼기
      </button>
    </div>
  )
}
function BulkSections({
  workbook,
  parts,
  unresolved,
  reading,
  apply,
}: {
  workbook: Original[]
  parts: Part[]
  unresolved: Original[]
  reading: boolean
  apply: (workbook: Original[]) => void
}) {
  const panel = useRef<HTMLDetailsElement>(null)
  const [selected, setSelected] = useState<Original[]>([])
  const [section, setSection] = useState(0)
  const continueAfterApply = useRef(false)
  function reset() {
    setSelected([])
    setSection(0)
  }
  useLayoutEffect(() => {
    reset()
    if (continueAfterApply.current) {
      continueAfterApply.current = false
      panel.current?.querySelector('input')?.focus()
    }
  }, [parts, workbook])

  function connect() {
    if (reading || !selected.length || !parts.some((p) => p.ordinal === section)) return
    const next = workbook.map((q) =>
      selected.includes(q) && q.section === undefined && !assign(parts, q) ? { ...q, section } : q,
    )
    if (unresolved.length - selected.length < 2) document.getElementById('added-questions')?.focus()
    else continueAfterApply.current = true
    apply(next)
  }

  return (
    <details className="bulk-sections" ref={panel}>
      <summary
        onClick={() => {
          if (panel.current?.open) reset()
        }}
      >
        여러 문제에 같은 근거 절 지정
      </summary>
      <fieldset disabled={reading} className="question-edit">
        <legend className="visually-hidden">근거 절 일괄 지정</legend>
        <p>아직 연결되지 않은 문제만 보여요. 같은 절에 속하는 문제를 골라 주세요.</p>
        <div role="group" aria-label="연결할 문제" className="bulk-questions">
          {unresolved.map((q, i) => {
            const prompt = Array.from(q.prompt.trim())
            return (
              <label key={i}>
                <input
                  type="checkbox"
                  checked={selected.includes(q)}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked ? [...selected, q] : selected.filter((v) => v !== q),
                    )
                  }
                />
                <span>
                  {q.number || '–'}번 {prompt.slice(0, 60).join('') || '본문 없음'}
                  {prompt.length > 60 && '…'}
                </span>
              </label>
            )
          })}
        </div>
        <label>
          함께 연결할 절
          <select value={section || ''} onChange={(e) => setSection(Number(e.target.value))}>
            <option value="">절을 선택하세요</option>
            {parts.map((part) => (
              <option key={part.ordinal} value={part.ordinal}>
                {part.ordinal}절 · {sectionLabel(part.title, part.text)}
              </option>
            ))}
          </select>
        </label>
        <div className="fixes">
          <button
            type="button"
            className="secondary"
            disabled={!section || !selected.length}
            onClick={connect}
          >
            선택한 {selected.length}개 연결
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              const node = panel.current!
              reset()
              node.open = false
              node.querySelector('summary')?.focus()
            }}
          >
            선택 취소
          </button>
        </div>
      </fieldset>
    </details>
  )
}

export function Questions({
  workbook,
  undoMove,
  reading,
  provider,
  fixes,
  manual,
  paste,
  update,
  parts,
}: Pick<Draft, 'workbook' | 'manual' | 'paste' | 'undoMove'> & {
  update: (change: Partial<Draft>) => void
  reading: boolean
  provider: Provider
  fixes: Fix[]
  parts: Part[]
}) {
  const [clear, setClear] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const added = useRef<number | null>(null)
  useLayoutEffect(() => {
    const index = added.current
    if (index === null) return
    added.current = null
    if (manual) editQuestion(index, 'prompt')
    else document.querySelector<HTMLElement>('#question-' + index + ' summary')?.focus()
  }, [workbook, manual])
  const { items, problems } = useMemo(() => parseWorkbook(paste), [paste])
  const problem = collectionProblem(workbook, items)
  const missingKeys = fixes.filter((fix) => fix.field === 'key')
  const missingSections = fixes.filter((fix) => fix.field === 'section')
  const unresolved = missingSections
    .map(({ index }) => workbook[index]!)
    .filter((q) => q.section === undefined)
  function add() {
    let number = (workbook.at(-1)?.number ?? 0) + 1
    if (!Number.isSafeInteger(number)) number = 1
    while (workbook.some((q) => q.number === number)) number++
    added.current = workbook.length
    update({ workbook: [...workbook, { number, prompt: '', options: ['', '', '', ''] }] })
  }
  return (
    <section className="import-step">
      <div className="import-row">
        <h2>
          <span className="step-number">2</span> 문제 <small>선택</small>
        </h2>
        <small>
          {workbook.length} / {provider === 'direct' ? maxDirectQuestions : maxAIQuestions}개
        </small>
      </div>
      <div className="question-mode">
        <button type="button" aria-pressed={!manual} onClick={() => update({ manual: false })}>
          문제 붙여넣기
        </button>
        <button type="button" aria-pressed={manual} onClick={() => update({ manual: true })}>
          하나씩 입력
        </button>
      </div>
      {manual ? (
        <button
          type="button"
          className="secondary"
          disabled={workbook.length >= maxDirectQuestions}
          onClick={add}
        >
          문항 추가
        </button>
      ) : (
        <>
          <label>
            <span className="visually-hidden">문제 원문</span>
            <textarea
              id="question-paste"
              rows={4}
              ref={input}
              value={paste}
              onChange={(e) => update({ paste: e.target.value })}
              placeholder={
                '1. 한 시간은 몇 분인가요?\n① 15분 ② 30분 ③ 60분 ④ 90분\n정답 ③\n해설: 풀이를 적어 주세요.'
              }
            />
          </label>
          {!paste.trim() ? (
            <details className="question-example">
              <summary>형식 예시 보기</summary>
              <pre>{example}</pre>
              <small>
                4지선다와 5지선다를 함께 넣을 수 있어요. 노션에서 Markdown으로 내보낸 노트는 zip
                압축을 풀고 .md 파일을 열어 주세요.
              </small>
            </details>
          ) : (
            <div className="workbook-preview">
              <h3 aria-live="polite">미리보기 · 문제 {items.length}개</h3>
              <Problems problems={problems} input={input} />
              {items.map((item) => (
                <article className="recognized" key={item.number}>
                  <strong>
                    {item.number}번　{item.prompt}
                  </strong>
                  <ol type="A">
                    {item.options.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ol>
                  <small>
                    정답 {item.key ?? '없음'}　해설 {item.note ? '있음' : '없음'}
                  </small>
                </article>
              ))}
              {problem && (
                <p className="import-warning">
                  <TriangleAlert size={16} /> {problem}
                </p>
              )}
              {problems.length > 0 && items.length > 0 && (
                <p>미리보기에 나온 문제만 넣어요. 나머지 줄은 사라져요.</p>
              )}
              {items.length > 0 && (
                <button
                  className="secondary"
                  type="button"
                  disabled={!!problem}
                  onClick={() => {
                    added.current = workbook.length
                    update({ workbook: [...workbook, ...items], paste: '' })
                  }}
                >
                  문제 {items.length}개 넣기
                </button>
              )}
            </div>
          )}
        </>
      )}
      {workbook.length > 0 && (
        <div>
          <div className="import-row workbook-header">
            <h3 id="added-questions" tabIndex={-1}>
              넣은 문제 {workbook.length}개
            </h3>
            {undoMove && (
              <div className="fixes" role="status">
                <small>문제 {workbook.length - undoMove.workbook.length}개를 옮겼어요.</small>
                <button
                  type="button"
                  className="link"
                  disabled={reading}
                  onClick={() => update(undoMove)}
                >
                  되돌리기
                </button>
              </div>
            )}
            <button type="button" className="link" onClick={() => setClear(true)}>
              모두 빼기
            </button>
          </div>
          {(missingKeys.length > 0 || missingSections.length > 0) && (
            <div className="fixes">
              {missingKeys.length > 0 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => editQuestion(missingKeys[0]!.index, 'key')}
                >
                  정답이 없는 문제 {missingKeys.length}개
                </button>
              )}
              {missingSections.length > 0 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => editQuestion(missingSections[0]!.index, 'section')}
                >
                  근거 절을 고르지 않은 문제 {missingSections.length}개
                </button>
              )}
            </div>
          )}
          {unresolved.length >= 2 && (
            <BulkSections
              workbook={workbook}
              parts={parts}
              unresolved={unresolved}
              reading={reading}
              apply={(next) => update({ workbook: next })}
            />
          )}
          {workbook.map((item, i) => (
            <details className="original" id={'question-' + i} key={i}>
              <summary>
                <ChevronRight size={16} aria-hidden="true" />
                <strong>{item.number || '–'}번</strong>
                <span className="question-excerpt">
                  {item.prompt.trim() || '문제 본문을 입력해 주세요.'}
                </span>
                <span className="question-meta">
                  {fixes.some((f) => f.index === i) && (
                    <small className="import-warning">
                      <TriangleAlert size={14} aria-hidden="true" />
                      확인 필요
                    </small>
                  )}
                  <small>정답 {item.key ?? '없음'}</small>
                  <small>해설 {item.note?.trim() ? '있음' : '없음'}</small>
                </span>
              </summary>
              <Editor
                item={item}
                parts={parts}
                change={(q) => update({ workbook: workbook.map((v, k) => (k === i ? q : v)) })}
                remove={() => {
                  // 열린 상태는 자리에 남는다. 그대로 두면 뒤 문항이 올라와 같은 버튼에 초점이 놓인다.
                  for (const row of document.querySelectorAll<HTMLDetailsElement>(
                    'details.original[open]',
                  ))
                    row.open = false
                  update({ workbook: workbook.filter((_, k) => k !== i) })
                  document
                    .getElementById(workbook.length > 1 ? 'added-questions' : 'question-paste')
                    ?.focus()
                }}
              />
            </details>
          ))}
        </div>
      )}
      {clear && (
        <Confirm
          title="문제를 모두 뺄까요?"
          accept="모두 빼기"
          no={() => setClear(false)}
          yes={() => {
            update({ workbook: [] })
            setClear(false)
          }}
        >
          넣은 문제 {workbook.length}개와 정답표, 해설이 사라져요.
        </Confirm>
      )}
    </section>
  )
}
