import { useEffect, useState } from 'react'
import { revisionAuthors } from '../../core/authorship.ts'
import type { StudyStore } from '../../adapters/study-store.ts'
import { command, type Chapter, type Volume } from './client.ts'
import { Confirm } from './Confirm.tsx'
import { Prose } from './Prose.tsx'

type Preview = ReturnType<StudyStore['previewRestore']>

function label(version: number) {
  return version === 1 ? '처음 설명' : version + '번째 설명'
}

export function RestoreDialog({
  book,
  section,
  cancel,
  restore,
}: {
  book: Volume
  section: Chapter[number]
  cancel: () => void
  restore: (target: number, explanation: string) => void
}) {
  const [target, setTarget] = useState(section.restoreTarget)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview | undefined>(() =>
    section.restoredExplanation === null
      ? undefined
      : {
          version: 1,
          explanation: section.restoredExplanation,
          restoredFrom: null,
          modelWritten: false,
          localWritten: false,
          cloudWritten: false,
        },
  )
  const { id: concept, version: base } = section
  const lesson = book.id
  useEffect(() => {
    if (base === 2) return
    let active = true
    command<Preview>('previewRestore', { lesson, concept, base, target })
      .then((value) => {
        if (active) setPreview(value)
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : '이전 설명을 확인하지 못했어요.')
      })
    return () => {
      active = false
    }
  }, [lesson, concept, base, target, retry])
  const selected = !error && preview?.version === target ? preview : undefined
  const provider = book.provider.startsWith('원문') ? '원문' : book.provider
  return (
    <Confirm
      title="이전 설명으로 되돌릴까요?"
      accept="되돌리기"
      no={cancel}
      disabled={!selected}
      yes={() => {
        if (selected) restore(target, selected.explanation)
      }}
    >
      {base > 2 && (
        <label>
          다시 넣을 설명{' '}
          <select
            className="secondary"
            value={target}
            onChange={(event) => {
              setError('')
              setPreview(undefined)
              setTarget(Number(event.target.value))
            }}
          >
            {Array.from({ length: base - 1 }, (_, i) => base - 1 - i).map((v) => (
              <option key={v} value={v}>
                {label(v)}
              </option>
            ))}
          </select>
        </label>
      )}
      {error ? (
        <div role="alert">
          {error}{' '}
          <button
            className="text-action"
            type="button"
            onClick={() => {
              setError('')
              setRetry((n) => n + 1)
            }}
          >
            다시 불러오기
          </button>
        </div>
      ) : selected ? (
        <>
          <p>
            {base === 2 ? '처음 설명을 다시 넣어요. ' : ''}지금 설명과 채점 결과는 기록에 남아요.
          </p>
          {base > 2 && (
            <small role="status">
              {selected.restoredFrom
                ? label(selected.restoredFrom) + '을 복원'
                : target === 1
                  ? provider
                  : '설명을 보완한 버전'}
              {selected.modelWritten && ' · ' + revisionAuthors([selected]) + '가 씀'}
            </small>
          )}
          <div className="restored" role="region" aria-label="다시 넣을 설명" tabIndex={0}>
            <Prose text={selected.explanation} />
          </div>
        </>
      ) : (
        <p role="status">이전 설명을 불러오고 있어요.</p>
      )}
    </Confirm>
  )
}
