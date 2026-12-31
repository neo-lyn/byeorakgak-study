import { cloudModelName } from './ollama-cloud.ts'
import type { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { adapt, type Context, type RevisionDraft } from '../core/adaptive.ts'
import type { StudyModel } from '../core/model.ts'

export const revisionSchema = `
 CREATE TABLE IF NOT EXISTS revisions(
  attempt TEXT NOT NULL, concept TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','running','failed','ready','held')),
  lease INTEGER NOT NULL DEFAULT 0, owner TEXT, body TEXT, digest TEXT,
  PRIMARY KEY(attempt,concept), FOREIGN KEY(attempt,concept) REFERENCES reviews,
  CHECK((state IN ('ready','held'))=(body IS NOT NULL AND digest IS NOT NULL))
 ) STRICT;`
type Key = { attempt: string; concept: string; base: number }
type Preparation = 'waiting' | 'running' | 'failed' | 'ready' | 'held' | 'authored' | 'damaged'
type Preview = {
  action: 'revise' | 'recheck'
  before: string
  after: string | null
  reason: string
  preparation: Preparation
  method?: 'example' | 'model'
  anchor?: string
  cloudWritten?: boolean
}
const expired = () => Date.now() + 30000
const checksum = (key: Key, before: string, body: string) =>
  createHash('sha256')
    .update(JSON.stringify([key.attempt, key.concept, key.base, before, body]))
    .digest('hex')

export function preview(
  db: DatabaseSync,
  key: Key,
  before: string,
  prepend: boolean,
  required: boolean,
): Preview | undefined {
  const row = db
    .prepare('SELECT state,lease,body,digest FROM revisions WHERE attempt=? AND concept=?')
    .get(key.attempt, key.concept)
  const damaged: Preview = {
    action: 'recheck',
    before,
    after: null,
    preparation: 'damaged',
    reason: '변경 제안을 검증할 수 없어 적용을 막았어요. 점수와 해설은 그대로예요.',
  }
  if (!row) return required ? damaged : undefined
  const state =
    row.state === 'running' && Number(row.lease) <= Date.now()
      ? 'failed'
      : (row.state as Preparation)
  const unready = { action: 'recheck' as const, after: null, before, preparation: state }
  if (state === 'waiting')
    return { ...unready, reason: '채점은 저장됐어요. 교재에서 이 개념을 다시 확인해 보세요.' }
  if (state === 'running')
    return { ...unready, reason: '제출한 답을 바탕으로 교재 설명을 준비하고 있어요.' }
  if (state === 'failed')
    return {
      ...unready,
      reason: '채점은 저장됐어요. AI 연결을 확인한 뒤 설명을 다시 준비할 수 있어요.',
    }
  if (typeof row.body !== 'string' || row.digest !== checksum(key, before, row.body)) return damaged
  const draft = JSON.parse(row.body) as RevisionDraft & { model?: string }
  if (draft.kind !== state) return damaged
  if (draft.kind === 'held') return { ...unready, reason: draft.reason }
  const { paragraph, anchor, reason, method } = draft
  return {
    action: 'revise',
    before,
    after: prepend ? paragraph + '\n\n' + before : before + '\n\n' + paragraph,
    reason,
    method,
    ...(method === 'model' && draft.model === cloudModelName ? { cloudWritten: true } : {}),
    anchor,
    preparation: 'ready',
  }
}

export interface PreparationOptions {
  concept?: string
  retry?: boolean
  signal?: AbortSignal
}
export async function prepare(
  db: DatabaseSync,
  key: Key,
  context: Context,
  model: StudyModel | undefined,
  options: PreparationOptions,
) {
  if (!model) return
  const owner = randomUUID()
  const { attempt, concept } = key
  const claim = db
    .prepare(
      `UPDATE revisions SET owner=?,lease=?,state='running'
 WHERE attempt=? AND concept=? AND (state='waiting' OR (?=1 AND (state='failed' OR (state='running' AND lease<=?))))
 AND EXISTS(SELECT 1 FROM reviews r WHERE r.attempt=revisions.attempt AND r.concept=revisions.concept AND r.state='pending' AND r.base=?)`,
    )
    .run(owner, expired(), attempt, concept, options.retry ? 1 : 0, Date.now(), key.base)
  if (!claim.changes) return
  const stop = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal
  const timer = setInterval(() => {
    try {
      const active = db
        .prepare(
          "UPDATE revisions SET lease=? WHERE attempt=? AND concept=? AND owner=? AND state='running'",
        )
        .run(expired(), attempt, concept, owner)
      if (!active.changes) stop.abort()
    } catch {
      stop.abort()
    }
  }, 5000)
  try {
    let draft: RevisionDraft
    try {
      draft = await adapt(context, model, signal)
    } catch {
      return
    }
    if (signal.aborted) return
    const body = JSON.stringify({ ...draft, model: model.name })
    db.prepare(
      `UPDATE revisions SET state=?,body=?,digest=?,owner=NULL,lease=0
 WHERE attempt=? AND concept=? AND owner=? AND state='running'
 AND EXISTS(SELECT 1 FROM reviews r JOIN attempts a ON a.id=r.attempt
 JOIN sections s ON s.lesson=a.lesson AND s.concept=r.concept
 WHERE r.attempt=revisions.attempt AND r.concept=revisions.concept AND a.state='submitted'
 AND r.state='pending' AND r.base=s.current AND r.base=?)`,
    ).run(draft.kind, body, checksum(key, context.before, body), attempt, concept, owner, key.base)
  } finally {
    clearInterval(timer)
    // Release only this reservation if publishing was interrupted or superseded.
    db.prepare(
      "UPDATE revisions SET state='failed',owner=NULL,lease=0 WHERE attempt=? AND concept=? AND owner=? AND state='running'",
    ).run(attempt, concept, owner)
  }
}
