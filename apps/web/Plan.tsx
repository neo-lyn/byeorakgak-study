import { useEffect, useRef, useState, type ReactNode } from 'react'
import { command } from './client.ts'
import { Confirm } from './Confirm.tsx'
export type Approval = { session: string; model: string; confirmedRequests: number }
type Connection = {
  state: 'pending' | 'ready' | 'error'
  message?: string
  models?: { slug: string; label: string }[]
}
export function Usage() {
  return (
    <a
      className="usage"
      href="https://chatgpt.com/settings/usage"
      target="_blank"
      rel="noopener noreferrer"
    >
      사용량 확인·한도 설정 ↗
    </a>
  )
}
export function Plan({
  footer,
  busy,
  size,
  count,
  requests,
  blocked,
  submit,
}: {
  footer: (ready: boolean, start: () => void) => ReactNode
  busy: boolean
  size: number
  count: number
  requests: number
  blocked: boolean
  submit: (approval: Approval) => Promise<void>
}) {
  const [modal, setModal] = useState<'notice' | 'send'>()
  const [session, setSession] = useState('')
  const [state, setState] = useState<Connection>()
  const [slug, select] = useState('')
  const [opening, setOpening] = useState(false)
  const connect = useRef<HTMLButtonElement>(null)
  const mounted = useRef(false)
  const error = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (state?.state === 'error') error.current?.focus()
  }, [state])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  function reset() {
    setSession('')
    setState(undefined)
    select('')
  }
  useEffect(() => {
    if (!session) return
    let disposed = false
    let timer: number
    async function check() {
      try {
        const next = await command<Connection>('planStatus', { session })
        if (disposed) return
        setState(next)
        if (next.state === 'error') setModal(undefined)
        if (next.state === 'ready') {
          select((current) => current || next.models![0]!.slug)
          timer = window.setTimeout(check, 2200)
        }
        if (next.state === 'pending') timer = window.setTimeout(check, 700)
      } catch {
        if (!disposed) setModal(undefined)
        if (!disposed)
          setState({
            state: 'error',
            message: '연결 상태를 확인할 수 없어요. 다시 로그인해 주세요.',
          })
      }
    }
    void check()
    return () => {
      disposed = true
      clearTimeout(timer)
      void command('planCancel', { session }).catch(() => {})
    }
  }, [session])
  async function login() {
    setModal(undefined)
    reset()
    const popup = window.open('about:blank', '_blank')
    if (!popup) {
      setState({
        state: 'error',
        message: '로그인 창이 차단됐어요. 이 페이지의 팝업을 허용해 주세요.',
      })
      return
    }
    popup.opener = null
    setOpening(true)
    try {
      const start = await command<{ session: string; url: string }>('planLogin', {
        quotaNotice: true,
      })
      if (!mounted.current || popup.closed) {
        popup.close()
        await command('planCancel', { session: start.session })
        return
      }
      setSession(start.session)
      setState({ state: 'pending' })
      popup.location.replace(start.url)
    } catch {
      popup.close()
      setState({ state: 'error', message: '로그인 창을 열지 못했어요. 다시 연결해 주세요.' })
    } finally {
      setOpening(false)
    }
  }
  return (
    <>
      <fieldset className="connect" disabled={busy || opening}>
        {state?.state === 'ready' ? (
          <>
            <label>
              ChatGPT 모델
              <select value={slug} onChange={(e) => select(e.target.value)}>
                {state.models!.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <p role="status">
              연결됨 · 로그인 시작 후 5분간 유효 · 생성 시 ChatGPT 플랜 한도 또는 크레딧 사용
            </p>
            <Usage />{' '}
            <button type="button" className="text-action" onClick={reset}>
              연결 해제
            </button>
          </>
        ) : state?.state === 'pending' ? (
          <>
            <p role="status">열린 창에서 로그인과 플랜 권한을 확인해 주세요.</p>
            <button type="button" className="secondary" onClick={reset}>
              연결 취소
            </button>
          </>
        ) : (
          <>
            {state?.message && (
              <p role="alert" tabIndex={-1} ref={error}>
                {state.message} <Usage />
              </p>
            )}
            <button
              ref={connect}
              type="button"
              className="secondary"
              onClick={() => setModal('notice')}
            >
              ChatGPT 연결
            </button>
          </>
        )}
      </fieldset>
      {footer(state?.state === 'ready' && !!slug, () => setModal('send'))}
      {modal === 'notice' && (
        <Confirm
          title="ChatGPT 플랜으로 만들기 전에"
          cancel="취소"
          accept="Continue with ChatGPT"
          yes={login}
          no={() => {
            setModal(undefined)
            connect.current?.focus()
          }}
        >
          <p>
            로그인만으로 한도는 줄지 않아요. 기본 계정 정보와 플랜 사용 권한을 요청하며, 학습 자료는
            아직 보내지 않아요.
          </p>
          <p>
            교재를 만들면 <strong>ChatGPT Work·Codex 공용 한도</strong>가 줄어들어요. 차감량은
            요청마다 다르고, 계정 설정에 따라 크레딧이 쓰일 수 있어요.
          </p>
          <p>
            크레딧 사용을 원하지 않으면 먼저 계정 설정을 확인해 주세요. 별도 API 키는 쓰지 않아요.
          </p>
          {!blocked && (
            <p>이 자료의 생성·검증 요청은 최대 {requests}회예요. 저장된 절은 재사용해요.</p>
          )}
          <Usage />
        </Confirm>
      )}
      {modal === 'send' && (
        <Confirm
          title="이 내용을 OpenAI에 보낼까요?"
          accept="보내고 만들기"
          no={() => setModal(undefined)}
          yes={() => {
            setModal(undefined)
            void submit({ session, model: slug, confirmedRequests: requests })
          }}
        >
          <strong>
            {state?.models?.find((m) => m.slug === slug)?.label} · 생성·검증 요청 최대 {requests}회
          </strong>
          <p>
            원문 {size.toLocaleString('ko-KR')}바이트와 문항 {count}개(보기 포함), 생성 중인 설명과
            문제를 보내요. 별도 정답표와 파일명, 내 답안은 제외해요.
          </p>
          <p>
            차감량은 요청 수와 달라요. ChatGPT 공용 한도를 쓰고, 설정에 따라 크레딧도 쓰일 수
            있어요. 중단해도 이미 쓴 한도는 되돌아오지 않을 수 있어요.
          </p>
          <p>저장과 채점은 이 기기에서 해요. 답안별 AI 보강에는 로컬 모델이 필요해요.</p>
          <Usage />
        </Confirm>
      )}
    </>
  )
}
