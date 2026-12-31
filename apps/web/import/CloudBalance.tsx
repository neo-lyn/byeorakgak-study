import { useEffect, useState } from 'react'
import type { CloudBalance as Balance } from '../../../adapters/ollama-cloud.ts'
import { command } from '../client.ts'
import { message } from './draft.ts'

export function CloudBalance() {
  const [usage, setUsage] = useState<Balance>()
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [refreshAt, setRefreshAt] = useState(0)
  useEffect(() => {
    if (!refreshAt) return
    const timer = window.setTimeout(() => setRefreshAt(0), Math.max(0, refreshAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [refreshAt])

  async function check() {
    setChecking(true)
    setError('')
    setUsage(undefined)
    try {
      const latest = await command<Balance>('cloudBalance')
      setUsage(latest)
      setRefreshAt(latest.checkedAt + 60000)
    } catch (e) {
      setError(message(e))
      setRefreshAt(Date.now() + 60000)
    } finally {
      setChecking(false)
    }
  }

  const empty =
    usage && ('session' in usage ? usage.session === 0 || usage.weekly === 0 : usage.balance === 0)
  return (
    <div>
      <button type="button" className="link" onClick={check} disabled={checking || !!refreshAt}>
        {checking ? '사용량 확인 중…' : usage || error ? '사용량 새로고침' : '남은 사용량 확인'}
      </button>
      <div role="status">
        {error && <p>{error}</p>}
        {usage && (
          <>
            <p>
              {'session' in usage
                ? '남은 사용량 · 현재 세션 ' + usage.session + '% · 이번 주 ' + usage.weekly + '%'
                : '잔액 ' + usage.balance + ' USD · 기본 제공량 ' + usage.allowance + ' USD'}
            </p>
            {empty && (
              <p>남은 기본 제공량이 없어요. 생성 전에 계정의 추가 요금 설정을 확인해 주세요.</p>
            )}
            <small>확인 시각 {new Date(usage.checkedAt).toLocaleString('ko-KR')}</small>
          </>
        )}
      </div>
      <small>Ollama Cloud에 1분에 한 번 조회할 수 있어요. 학습 자료는 보내지 않아요.</small>
    </div>
  )
}
