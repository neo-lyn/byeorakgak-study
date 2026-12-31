import { Fragment, useEffect, useState } from 'react'
import { ChosenOption } from '../Panel.tsx'
import { command, type Chapter } from '../client.ts'

type Section = Chapter[number]
type Trouble = NonNullable<Section['trouble']>

export type Start = (action: 'start' | 'retake' | 'followUp', args: object) => void

function evidence(item: Trouble['items'][number]) {
  const number = item.number + '번'
  if (item.kind === 'unknown') return number + '은 모르겠다고 했어요'
  if (item.kind === 'guessed') return number + '은 찍어서 맞혔어요'
  return (
    <>
      {number}에서 <ChosenOption text={item.chosen ?? ''} />
    </>
  )
}

export function Note({
  section,
  trouble,
  start,
  compare,
  refresh,
  local,
}: {
  section: Section
  trouble: Trouble
  start: Start
  compare: (id: string, concept: string) => void
  refresh: () => Promise<void>
  local: boolean
}) {
  const { proposal, practice, id: concept } = section
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function retry() {
    if (!proposal || busy) return
    setBusy(true)
    try {
      await command('prepareRevisions', { id: proposal.attempt })
      await refresh()
      setError(false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  function action() {
    if (proposal?.state === 'ready')
      return (
        <button className="text-action" onClick={() => compare(proposal.attempt, concept)}>
          바뀐 설명 보기
        </button>
      )
    if (proposal?.state === 'preparing' || busy)
      return <small role="status">이 부분을 풀어서 설명하는 글을 준비하고 있어요</small>
    if (proposal?.state === 'failed' && local)
      return (
        <button className="text-action" onClick={retry}>
          설명 다시 준비
        </button>
      )
    if (practice)
      return (
        <button
          className="text-action"
          onClick={() => start('followUp', { id: practice.attempt, concept })}
        >
          새 사례 풀기
        </button>
      )
    return (
      <button className="text-action" onClick={() => start('retake', { id: trouble.attempt })}>
        {section.retakeIncludesOthers ? '틀린 문제 다시 풀기' : '이 개념만 다시 풀기'}
      </button>
    )
  }
  return (
    <aside role="note" className="reading-note">
      <p>
        {trouble.items.slice(0, 2).map((item, i) => (
          <Fragment key={item.number}>
            {i > 0 && '. '}
            {evidence(item)}
          </Fragment>
        ))}
        {trouble.items.length > 2 && <small> 외 {trouble.items.length - 2}문항</small>}
      </p>
      {error && <small role="alert">설명 준비 상태를 확인하지 못했어요.</small>}
      {action()}
    </aside>
  )
}

// A single read covers every pending concept, including concurrent retries.
export function useProposals(lesson: string, original: Chapter) {
  const [latest, setLatest] = useState<{ original: Chapter; updated: Chapter }>()
  const chapter = latest?.original === original ? latest.updated : original
  const [offline, setOffline] = useState(false)
  const [local, setLocal] = useState(false)
  const hasFailure = chapter.some((s) => s.trouble && s.proposal?.state === 'failed')
  useEffect(() => {
    if (!hasFailure) return
    let active = true
    command<{ configured: boolean }>('localAI').then(
      (status) => {
        if (active) setLocal(status.configured === true)
      },
      () => {
        if (active) setLocal(false)
      },
    )
    return () => {
      active = false
    }
  }, [hasFailure, lesson])
  async function refresh() {
    const updated = await command<Chapter>('book', { lesson })
    setLatest({ original, updated })
    setOffline(false)
  }
  useEffect(() => {
    if (offline || !chapter.some((s) => s.trouble && s.proposal?.state === 'preparing')) return
    const timer = setTimeout(() => refresh().catch(() => setOffline(true)), 1000)
    return () => clearTimeout(timer)
  }, [chapter, lesson, offline])
  return { chapter, refresh, offline, local }
}
