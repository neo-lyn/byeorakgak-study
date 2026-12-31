import { useState } from 'react'
import { estimate, type Part } from '../../../core/outline.ts'
import { maxAIQuestions } from '../../../core/notes.ts'
import type { LocalStatus } from '../../../adapters/local-ai.ts'
import { Confirm } from '../Confirm.tsx'
import { Plan, type Approval } from '../Plan.tsx'
import { CloudBalance } from './CloudBalance.tsx'
import { LocalAI } from './LocalAI.tsx'
import { editQuestion } from './Questions.tsx'
import { validRange } from './Source.tsx'
import { isDemo } from '../client.ts'
import type { Draft, Fix, Provider } from './draft.ts'

const choices = [
  [
    'direct',
    '바로 만들기',
    isDemo
      ? '예시 노트의 정답표로 채점해요. 체험판에는 교재가 저장되지 않아요.'
      : 'AI 없이 원문 그대로 읽고, 넣은 문제를 정답표로 채점해요. 자료는 이 기기에만 남아요.',
  ],
  [
    'local',
    '로컬 AI로 만들기',
    '이 기기의 AI가 설명을 쓰고 문제를 검산해요. 자료는 이 기기에서만 처리해요.',
  ],
  [
    'ollama',
    'Ollama Cloud로 만들기',
    'DeepSeek V4.1 Flash가 설명을 쓰고 문제를 검산해요. 전송 전 자료와 요청 횟수를 확인해 주세요.',
  ],
  [
    'chatgpt',
    'ChatGPT 플랜으로 만들기',
    '이번 교재의 원문과 문제를 OpenAI에 보내요. 보내기 전에 내용을 확인하고 동의해 주세요.',
  ],
] as const

export function Method({
  editPaste,
  form,
  fixes,
  parts,
  provider,
  choose,
  local,
  cloud,
  running,
  busy,
  limit,
  length,
  reading,
  onLocalChange,
  submit,
}: {
  editPaste: () => void
  form: Pick<Draft, 'course' | 'chapter' | 'workbook' | 'text' | 'pdf' | 'paste'>
  fixes: Fix[]
  parts: Part[]
  provider: Provider
  choose: (value: Provider) => void
  local: LocalStatus
  cloud: boolean
  running: boolean
  busy: boolean
  limit: string
  length: number
  reading: boolean
  onLocalChange: (status: LocalStatus) => void
  submit: (approval?: Approval | { confirmed: true; confirmedRequests: number }) => Promise<void>
}) {
  const [confirm, setConfirm] = useState(false)
  const [checking, setChecking] = useState('')
  const { course, chapter, workbook, text, pdf } = form
  const direct = provider === 'direct'
  const requests = direct || limit ? 0 : estimate(parts, workbook)
  const reasons: string[] = []
  const fields: { label: string; focus: () => void }[] = []
  function field(label: string, id: string) {
    fields.push({ label, focus: () => document.getElementById(id)?.focus() })
  }
  if (reading) reasons.push('파일을 다 읽을 때까지 기다려 주세요.')
  else if (pdf && !validRange(pdf)) field('쪽 범위를 확인해 주세요.', 'pdf-start')
  else if (limit) field(limit, 'lecture-text')
  else if (!parts.length) field('강의 원문을 넣어 주세요.', 'lecture-text')
  else if (!direct && !requests) field('원문에서 표시한 절을 확인해 주세요.', 'lecture-text')
  if (!course.trim() || !chapter.trim())
    field(
      [!course.trim() && '과목', !chapter.trim() && '단원'].filter(Boolean).join('과 ') +
        '을 입력해 주세요.',
      !course.trim() ? 'import-course' : 'import-chapter',
    )
  if (form.paste.trim())
    fields.push({
      label: '문제 붙여넣기에서 문제를 추가하거나 입력을 비워 주세요.',
      focus: editPaste,
    })
  if (!direct && workbook.length > maxAIQuestions)
    reasons.push(
      `AI로 만들 때는 문제를 ${maxAIQuestions}개까지 넣을 수 있어요. 지금은 ${workbook.length}개예요. ‘바로 만들기’를 고르거나 문제를 나눠 주세요.`,
    )
  if (!direct && running) reasons.push('진행 중인 작업이 끝나면 만들 수 있어요.')
  if (provider === 'local' && !local.configured) reasons.push('로컬 AI를 연결해 주세요.')
  if (provider === 'ollama' && !cloud)
    reasons.push(
      '서버의 .env 파일에 OLLAMA_API_KEY를 설정하고 벼락각을 다시 시작해 주세요. 서버 주소는 https://ollama.com만 지원해요.',
    )
  if (checking) reasons.push('AI 확인이 끝나면 만들 수 있어요.')
  const blocked = !!reasons.length || !!fixes.length || !!fields.length
  function footer(ready: boolean, start: () => void) {
    return (
      <footer className="make-book">
        <div>
          <strong>
            원문 {length.toLocaleString('ko-KR')}자 · 문제 {workbook.length}개
          </strong>
          <div id="import-guidance" aria-live="polite">
            {fields.map(({ label, focus }) => (
              <button type="button" className="link" key={label} onClick={focus}>
                {label}
              </button>
            ))}
            {reasons.map((reason) => (
              <p key={reason}>{reason}</p>
            ))}
            {!ready && <p>ChatGPT에 연결해 주세요.</p>}
            {fixes.length > 0 && (
              <div className="fixes">
                {fixes.map((f) => (
                  <button
                    type="button"
                    key={f.index + '-' + f.label}
                    className="link"
                    onClick={() => editQuestion(f.index, f.field)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <button
          className="primary"
          type="button"
          aria-describedby="import-guidance"
          disabled={!ready || blocked || busy}
          onClick={(e) => {
            if (e.currentTarget.form?.reportValidity()) start()
          }}
        >
          교재 만들기
        </button>
      </footer>
    )
  }
  return (
    <section className="import-step">
      <h2>
        <span className="step-number">3</span> 만들기
      </h2>
      <fieldset className="methods" disabled={!!checking}>
        <legend className="visually-hidden">생성 방식</legend>
        {choices.map(([value, title, description]) => (
          <label key={value}>
            <input
              type="radio"
              name="provider"
              disabled={isDemo}
              aria-label={title}
              aria-describedby={'about-' + value}
              checked={provider === value}
              onChange={() => choose(value)}
            />
            <span>
              {title}
              <small id={'about-' + value}>{description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {provider === 'local' && (
        <LocalAI
          local={local}
          running={running}
          onLocalChange={(status) => {
            choose('local')
            onLocalChange(status)
          }}
          checking={checking}
          setChecking={setChecking}
        />
      )}
      {!direct && (
        <div className="ai-estimate">
          {provider === 'ollama' && cloud && <CloudBalance />}
          {requests > 0 && (
            <p>
              생성·검증 요청은 최대 {requests}회예요.{' '}
              {provider === 'local' && '걸리는 시간은 컴퓨터 성능에 따라 달라요.'}
            </p>
          )}
          <small>AI가 쓴 내용은 원문과 대조해 주세요. 민감한 정보는 넣지 마세요.</small>
        </div>
      )}
      {provider === 'chatgpt' ? (
        <Plan
          busy={busy}
          blocked={blocked}
          size={new TextEncoder().encode(text).length}
          count={workbook.length}
          requests={requests}
          submit={submit}
          footer={footer}
        />
      ) : (
        footer(true, () => (provider === 'ollama' ? setConfirm(true) : void submit()))
      )}
      {confirm && provider === 'ollama' && (
        <Confirm
          title="이 교재를 Ollama Cloud로 보낼까요?"
          accept="이 교재만 전송"
          no={() => setConfirm(false)}
          yes={() => {
            setConfirm(false)
            if (!blocked && !busy) void submit({ confirmed: true, confirmedRequests: requests })
          }}
        >
          <p>
            {course} · {chapter}
          </p>
          <p>
            원문 {length.toLocaleString('ko-KR')}자와 문제 {workbook.length}개, 보기, AI가 만든
            내용을 DeepSeek V4.1 Flash에 보내요. 직접 입력한 정답표와 해설은 보내지 않아요.
          </p>
          <p>
            생성·검증에 최대 {requests}회 요청해요. 계정 사용량에 반영되고 요금이 발생할 수 있어요.
            취소해도 이미 보낸 자료는 회수할 수 없어요.
          </p>
        </Confirm>
      )}
    </section>
  )
}
