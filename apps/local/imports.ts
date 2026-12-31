import { ReasoningLimit } from '../../adapters/local-server.ts'
import { buildChapter, chapterId } from '../../core/chapter.ts'
import { sectionsOf, estimate } from '../../core/outline.ts'
import type { StudyStore } from '../../adapters/study-store.ts'
import type { ImportJob } from '../../adapters/imports.ts'
import type { StudyInput } from '../../core/build.ts'
import type { StudyModel } from '../../core/model.ts'
import { ModelInputLimit, StudyError } from '../../core/study-error.ts'

const stages = {
  audit: '설명을 확인하고 있어요.',
  teach: '개념 교재를 쓰고 있어요.',
  solve: '문제와 각 보기를 풀고 있어요.',
  verify: '정답과 원문 근거를 대조하고 있어요.',
  generate: '새 사례를 만들고 있어요.',
  revise: '본문을 검토하고 있어요.',
}
const reasons = {
  ambiguous:
    '정답을 하나로 확정할 수 없어 보류했어요. 원문을 다시 열어 조건과 보기를 확인해 주세요.',
  answer_mark: '지문이나 보기에서 정답 표시를 분리해 정답표에 넣어 주세요.',
  key_conflict: '정답과 원문 근거가 일치하는지 확인해 주세요.',
  duplicate: 'AI가 만든 새 사례를 다른 문항과 구별하기 어려워요.',
  generated_conflict:
    'AI가 만든 새 사례의 정답을 하나로 확정하지 못했어요. 원문은 그대로 저장했어요.',
  generated_evidence:
    'AI가 만든 새 사례의 풀이와 원문 근거를 검증하지 못했어요. 원문을 다시 열어 생성 방식을 선택하세요.',
  malformed: '입력이나 생성 결과를 검증하지 못했어요.',
  too_large: '한 개념씩 나누거나 문항 수를 줄여 주세요.',
  unreadable: '이미지나 빈 페이지를 확인해 주세요.',
}

export class ImportService {
  #journal: StudyStore['imports']
  #currentModel: () => StudyModel | undefined
  #tasks = new Map<string, { job: ImportJob; abort: AbortController; result: Promise<void> }>()
  #closed = false
  constructor(store: StudyStore, model?: StudyModel | (() => StudyModel | undefined)) {
    this.#journal = store.imports
    this.#currentModel = typeof model === 'function' ? model : () => model
  }
  assertCanChangeModel() {
    if (this.#journal.list().some((job) => job.state === 'running'))
      throw new StudyError('교재를 만들고 있어요. 완료하거나 취소한 뒤에 로컬 AI를 바꿔 주세요.')
  }
  list() {
    return this.#journal.list()
  }
  original(id: string) {
    return this.#journal.original(id)
  }
  preview(id: string) {
    return this.#journal.preview(id)
  }
  #runtime() {
    const model = this.#currentModel()
    if (this.#closed || !model) throw new StudyError('먼저 로컬 AI를 연결해 주세요.')
    return model
  }
  start(input: StudyInput, approved?: StudyModel) {
    if (this.#closed) throw new StudyError('서버를 다시 시작하세요.')
    const model = approved ?? this.#runtime()
    const snapshot = structuredClone(input)
    const { job, created } = this.#journal.begin(snapshot, model.name)
    if (!created && approved && job.provider !== 'local') {
      if (job.state === 'running') throw new StudyError('이 교재는 이미 만들고 있어요.')
      if (job.state === 'ready') throw new StudyError('이미 만든 교재예요. 서재에서 열어 주세요.')
      if (this.#journal.list().some((other) => other.state === 'running'))
        throw new StudyError('다른 교재를 만들고 있어요. 완료한 뒤 다시 시도해 주세요.')
      const saved = this.#journal.original(job.id)
      if (chapterId(saved, model.name) !== job.id)
        throw new StudyError('저장한 원문을 다시 확인하세요.')
      const next = this.#journal.retry(job.id, job.attempt)
      this.#launch(next, snapshot, model)
      return next
    }
    if (created) this.#launch(job, snapshot, model)
    return job
  }
  retry(id: string, attempt: number) {
    if (this.#journal.get(id).provider !== 'local')
      throw new StudyError('원문을 다시 열어 이번 전송을 승인해 주세요.')
    const model = this.#runtime()
    const input = this.#journal.original(id)
    if (chapterId(input, model.name) !== id)
      throw new StudyError('모델이나 학습 규칙이 변경됐어요. 원문을 열어 새 교재로 만들어 주세요.')
    const job = this.#journal.retry(id, attempt)
    this.#launch(job, input, model)
    return job
  }
  cancel(id: string, attempt: number) {
    this.#journal.stop({ id, attempt }, 'cancelled', '생성을 취소했어요. 원문은 저장돼 있어요.')
    this.#tasks.get(id + ':' + attempt)?.abort.abort()
    return this.#journal.get(id)
  }
  #launch(job: ImportJob, input: StudyInput, model: StudyModel) {
    const abort = new AbortController()
    const key = job.id + ':' + job.attempt
    const result = this.#generate(job, input, model, abort).finally(() => this.#tasks.delete(key))
    this.#tasks.set(key, { job, abort, result })
  }
  async #generate(job: ImportJob, input: StudyInput, model: StudyModel, abort: AbortController) {
    let message = job.message
    let prefix = ''
    let current = 0,
      totalSections = 0
    const heartbeat = setInterval(() => {
      try {
        this.#journal.renew(job, message)
      } catch {
        abort.abort()
      }
    }, 5000)
    try {
      let step = 0
      const count = estimate(sectionsOf(input.source), input.workbook)
      const result = await buildChapter(
        input,
        {
          name: model.name,
          generate: (request, signal) => {
            message = prefix + ++step + ' / ' + count + ' · ' + stages[request.stage]
            this.#journal.renew(job, message)
            return model.generate(request, signal)
          },
        },
        abort.signal,
        {
          start: (part, total) => {
            current = part.ordinal
            totalSections = total
            prefix = part.ordinal + '절 / ' + total + '절 · '
          },
          load: (id, ordinal) => this.#journal.cached(id, job.id, ordinal),
          save: (part, lesson) => this.#journal.savePart(job, part, lesson),
        },
      )
      abort.signal.throwIfAborted()
      if (result.status === 'ready') this.#journal.complete(job, result.lesson)
      else {
        const message = result.issues
          .map(
            (i) =>
              (i.section ? i.section + '절 · ' : '') +
              (i.number ? i.number + '번 · ' : '') +
              (i.code === 'ambiguous' && i.number === undefined
                ? 'AI가 만든 새 사례의 정답을 하나로 확정할 수 없어 보류했어요. 원문에 판단 기준을 보완하거나 직접 만든 문제를 사용해 주세요.'
                : reasons[i.code]),
          )
          .join(' ')
        this.#journal.stop(job, 'held', message || '생성 결과를 검토해 주세요.')
      }
    } catch (error) {
      if (abort.signal.aborted && this.#closed) return
      try {
        const stopped = current
          ? this.#journal.get(job.id).saved +
            '/' +
            totalSections +
            '절 저장 · ' +
            current +
            '절에서 중단. '
          : ''
        if (abort.signal.aborted)
          this.#journal.stop(job, 'interrupted', '생성이 중단됐어요. 원문은 저장돼 있어요.')
        else if (job.provider !== 'local' && error instanceof StudyError)
          this.#journal.stop(
            job,
            'failed',
            stopped + error.message + ' 원문을 다시 열어 생성 방식을 선택하세요.',
          )
        else if (error instanceof ReasoningLimit) this.#journal.stop(job, 'failed', error.message)
        else if (error instanceof ModelInputLimit) this.#journal.stop(job, 'held', error.message)
        else
          this.#journal.stop(
            job,
            'failed',
            stopped +
              '교재를 만들지 못했어요. 원문은 저장돼 있어요. 모델 설정과 저장 공간을 확인하세요.',
          )
      } catch {
        // A cancelled or expired attempt no longer owns the row. A failed write expires with the lease.
      }
    } finally {
      clearInterval(heartbeat)
    }
  }
  async idle() {
    await Promise.all([...this.#tasks.values()].map((t) => t.result))
  }
  async close() {
    this.#closed = true
    for (const { job, abort } of this.#tasks.values()) {
      if (abort.signal.aborted) continue
      abort.abort()
      // A model may ignore cancellation until after the shutdown deadline.
      const saved = this.#journal.get(job.id)
      if (saved.attempt === job.attempt && saved.state === 'running')
        this.#journal.stop(job, 'interrupted', '생성이 중단됐어요. 원문은 저장돼 있어요.')
    }
    await this.idle()
  }
}
