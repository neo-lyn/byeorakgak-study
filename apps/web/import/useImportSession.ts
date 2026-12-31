import { useEffect, useRef, useState } from 'react'
import type { ImportJob } from '../../../adapters/imports.ts'
import type { LocalStatus } from '../../../adapters/local-ai.ts'
import { command, type Shelf } from '../client.ts'
import { message } from './draft.ts'

export type Overview = { local: LocalStatus; cloud: boolean; jobs: ImportJob[] }

export function useImportSession(tabs: BroadcastChannel | null) {
  const [shelf, setShelf] = useState<Shelf>()
  const [masked, setMasked] = useState<false | 'exam' | 'offline'>(false)
  const [overview, setOverview] = useState<Overview>()
  const [recent, setRecent] = useState('')
  const [error, setError] = useState('')
  const [revision, reload] = useState(0)
  const active = useRef(false)
  const serial = useRef(0)
  function refresh(id?: string) {
    if (id) setRecent(id)
    reload((n) => n + 1)
  }
  function hide(reason: 'exam' | 'offline') {
    serial.current++
    active.current = false
    setMasked(reason)
    setOverview(undefined)
    setError('')
  }
  async function verify(resume = false) {
    const id = ++serial.current
    try {
      const rows = await command<Shelf>('library')
      if (id !== serial.current) return
      if (rows.some((b) => b.draft)) {
        hide('exam')
        if (resume) setError('진행 중인 풀이를 제출하거나 종료한 뒤 다시 열어 주세요.')
      } else {
        setShelf(rows)
        if (resume) {
          setError('')
          setMasked(false)
        }
      }
    } catch {
      if (id !== serial.current) return
      hide('offline')
      setError('서재와 연결이 끊겼어요. 벼락각이 켜져 있는지 확인해 주세요.')
    }
  }
  useEffect(() => {
    function check() {
      if (!document.hidden) void verify()
    }
    const mask = () => hide('exam')
    void verify()
    tabs?.addEventListener('message', mask)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    return () => {
      serial.current++
      active.current = false
      tabs?.removeEventListener('message', mask)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
    }
  }, [tabs])
  useEffect(() => {
    if (masked || !shelf) return
    active.current = true
    let disposed = false
    let timer: number | undefined
    async function poll() {
      try {
        const result = await command<Overview>('imports')
        if (disposed || !active.current) return
        setOverview(result)
        const current = result.jobs.find((j) => j.state === 'running')
        if (current) {
          setRecent(current.id)
          timer = window.setTimeout(poll, 800)
        }
      } catch (e) {
        if (!disposed) setError(message(e))
      }
    }
    void poll()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [masked, shelf, revision])

  return {
    shelf,
    masked,
    resume: () => verify(true),
    overview,
    setOverview,
    recent,
    error,
    setError,
    active,
    refresh,
  }
}
