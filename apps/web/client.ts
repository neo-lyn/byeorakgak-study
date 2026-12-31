import type { StudyStore } from '../../adapters/study-store.ts'
export const isDemo = false
export type Shelf = ReturnType<StudyStore['library']>
export type Volume = Shelf[number]
export type Chapter = ReturnType<StudyStore['book']>
export async function command<T>(
  name: string,
  data: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const result = await fetch('/api/' + name, {
    method: 'POST',
    ...(signal && { signal }),
    keepalive: name === 'place',
    headers: { 'content-type': 'application/json', 'x-study-client': 'local' },
    body: JSON.stringify(data),
  }).catch(() => {
    throw new Error('로컬 서버에 연결할 수 없어요. 서버를 다시 시작한 뒤 저장 상태를 확인하세요.')
  })
  const body = await result.json()
  if (!result.ok) throw new Error(body.error || '저장 상태를 다시 확인하세요.')
  return body
}

/** PDF 본문은 JSON 명령으로 보낼 수 없어 바이트 그대로 올린다. */
export function uploadPdf(file: File, signal: AbortSignal) {
  return fetch('/api/pdf', {
    method: 'POST',
    headers: { 'content-type': 'application/pdf', 'x-study-client': 'local' },
    body: file,
    signal,
  })
}

export type Draft = ReturnType<StudyStore['resume']>
export type Result = ReturnType<StudyStore['review']>
export type History = ReturnType<StudyStore['history']>
export type Change = Result['changes'][number]
export type Reading = {
  book: Volume
  chapter: Chapter
  recent?: Change | undefined
  initial?: number
}
