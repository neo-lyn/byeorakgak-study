import { useEffect, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { Found, LocalStatus } from '../../../adapters/local-ai.ts'
import { command } from '../client.ts'
import { message } from './draft.ts'

const labels = {
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  'llama-server': 'llama-server',
}
function Instructions() {
  return (
    <div className="setup">
      <p>
        사용할 수 있는 모델을 찾지 못했어요. 아래 방법 중 하나로 준비한 뒤 다시 찾기를 눌러 주세요.
      </p>
      <strong>Ollama</strong>
      <p>Ollama를 설치하고 실행해 주세요. 터미널에서 모델을 받아 주세요.</p>
      <code>ollama pull qwen3:4b</code>
      <p>서버가 꺼져 있으면 이 명령으로 시작해 주세요.</p>
      <code>ollama serve</code>
      <strong>LM Studio</strong>
      <p>
        LM Studio를 설치하고 모델을 내려받아 불러와 주세요. Developer에서 로컬 서버를 시작해 주세요.
      </p>
      <code>lms server start</code>
      <small>
        직접 실행하려면 BG_LLAMA와 BG_MODEL에 실행기와 모델 파일의 절대 경로를 설정한 뒤 앱을 다시
        열어 주세요.
      </small>
    </div>
  )
}
export function LocalAI({
  local,
  running,
  onLocalChange,
  checking,
  setChecking,
}: {
  local: LocalStatus
  running: boolean
  onLocalChange: (status: LocalStatus) => void
  checking: string
  setChecking: (status: string) => void
}) {
  const [found, setFound] = useState<Found[]>()
  const [error, setError] = useState('')
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) alert.current?.focus()
  }, [error])
  async function run(choice?: { base: string; model: string } | null, label?: string) {
    if (checking) return
    setError('')
    setChecking(
      choice === null
        ? '연결을 해제하고 있어요.'
        : choice
          ? (label ?? choice.model) + ' 모델을 확인하고 있어요.'
          : '실행 중인 AI를 찾고 있어요.',
    )
    try {
      if (choice === undefined) setFound(await command<Found[]>('localAIScan'))
      else {
        await command(choice ? 'localAISelect' : 'localAIClear', choice ?? {})
        const status = await command<LocalStatus>('localAI')
        if (choice && status.source !== 'server')
          throw Error('선택한 모델을 확인하지 못했어요. 다시 찾아 주세요.')
        if (!choice && status.source === 'server') throw Error('연결 상태를 다시 확인해 주세요.')
        setFound(undefined)
        onLocalChange(status)
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setChecking('')
    }
  }
  return (
    <div className="local-ai">
      {local.message && <p>{local.message}</p>}
      {local.configured && <strong role="status">{local.label} 연결됨</strong>}
      {error && (
        <p className="import-warning" tabIndex={-1} ref={alert} role="alert">
          <TriangleAlert size={16} /> {error}
        </p>
      )}
      {checking && <p role="status">{checking}</p>}
      <fieldset disabled={!!checking || running}>
        {found?.map((server) => (
          <div key={server.base} className="runtime">
            <strong>{labels[server.runtime]}</strong>
            {!server.models.length && <p>불러온 모델이 없어요.</p>}
            {server.models.map((m) => (
              <div key={m.id}>
                <button
                  type="button"
                  className="secondary"
                  disabled={m.remote}
                  onClick={() => run({ base: server.base, model: m.id }, m.label)}
                >
                  {m.label ?? m.id}
                </button>
                <small>
                  {m.remote ? '원격 모델은 자료가 기기 밖으로 나가서 선택할 수 없어요.' : m.note}
                </small>
              </div>
            ))}
          </div>
        ))}
        {found && !found.some((s) => s.models.some((m) => !m.remote)) && <Instructions />}
        <div className="local-actions">
          <button
            className={local.configured ? 'link' : 'secondary'}
            type="button"
            onClick={() => run()}
          >
            {found ? '다시 찾기' : local.configured ? '다른 AI 찾기' : 'AI 찾기'}
          </button>
          {local.source === 'server' && (
            <button type="button" className="link" onClick={() => run(null)}>
              연결 해제
            </button>
          )}
        </div>
      </fieldset>
    </div>
  )
}
