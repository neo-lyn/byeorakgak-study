import type { OllamaCloud } from '../../adapters/ollama-cloud.ts'
import type { StudyModel } from '../../core/model.ts'
import type { ChatGPT } from '../../adapters/chatgpt.ts'
import type { LocalAI } from '../../adapters/local-ai.ts'
import type { StudyStore } from '../../adapters/study-store.ts'
import type { Answer } from '../../core/assessment.ts'
import { buildDirect } from '../../core/direct.ts'
import { directIssueMessage } from '../../core/direct-issues.ts'
import { sectionsOf, estimate } from '../../core/outline.ts'
import { StudyError } from '../../core/study-error.ts'
import { chemistry } from '../../examples/chemistry.ts'
import type { ImportService } from './imports.ts'
import { BadInput, fields, index, text } from './input.ts'
import { upload } from './upload.ts'

function response(value: unknown): Answer | null {
  if (value === null) return null
  if (typeof value !== 'object' || !('kind' in value)) throw new BadInput()
  if (value.kind === 'unknown') {
    fields(value, 'kind')
    return { kind: 'unknown' }
  }
  if (
    value.kind !== 'choice' ||
    !('optionId' in value) ||
    !('guessed' in value) ||
    typeof value.guessed !== 'boolean'
  )
    throw new BadInput()
  fields(value, 'kind', 'optionId', 'guessed')
  return { kind: 'choice', optionId: text(value.optionId), guessed: value.guessed }
}

interface Context {
  store: StudyStore
  imports: ImportService
  local: LocalAI
  cloud?: OllamaCloud | undefined
  plan: ChatGPT
  callback: string
  currentModel: () => StudyModel | undefined
  signal: AbortSignal
  startFeedback: (
    id: string,
    retry: boolean,
    approved?: { concept: string; model: StudyModel },
  ) => void
}

type Command = (context: Context, data: unknown) => unknown

export const commands = {
  localAI({ local, cloud }, data) {
    fields(data)
    return { ...local.status(), ...(cloud ? { cloud: true } : {}) }
  },
  localAIScan({ local }, data) {
    fields(data)
    return local.scan()
  },
  localAISelect({ imports, local }, data) {
    fields(data, 'base', 'model')
    const choice = { base: text(data.base), model: text(data.model) }
    imports.assertCanChangeModel()
    return local.select(choice, () => imports.assertCanChangeModel())
  },
  localAIClear({ imports, local }, data) {
    fields(data)
    imports.assertCanChangeModel()
    return local.clear()
  },
  planLogin({ plan, callback }, data) {
    fields(data, 'quotaNotice')
    if (data.quotaNotice !== true) throw new BadInput()
    return plan.begin(callback)
  },
  planStatus({ plan }, data) {
    fields(data, 'session')
    return plan.status(text(data.session))
  },
  planCancel({ plan }, data) {
    fields(data, 'session')
    plan.cancel(text(data.session))
    return { closed: true }
  },
  planImport({ imports, plan }, data) {
    fields(data, 'session', 'model', 'confirmedRequests', 'form')
    const input = upload(data.form)
    const count = estimate(sectionsOf(input.source), input.workbook)
    if (data.confirmedRequests !== count) throw new BadInput()
    return plan.take(text(data.session), text(data.model), count, (model) =>
      imports.start(input, model),
    )
  },
  cloudBalance({ cloud }, data) {
    fields(data)
    if (!cloud) throw new StudyError('Ollama Cloud 설정을 확인해 주세요.')
    return cloud.balance()
  },
  cloudImport({ imports, cloud }, data) {
    fields(data, 'form', 'confirmed', 'confirmedRequests')
    const input = upload(data.form)
    const count = estimate(sectionsOf(input.source), input.workbook)
    if (data.confirmed !== true || data.confirmedRequests !== count) throw new BadInput()
    if (!cloud) throw new StudyError('Ollama Cloud 설정을 확인해 주세요.')
    return imports.start(input, cloud.approve(count))
  },
  cloudRevision({ store, cloud, startFeedback }, data) {
    fields(data, 'id', 'concept', 'confirmed', 'confirmedRequests')
    const id = text(data.id)
    const concept = text(data.concept)
    if (data.confirmed !== true || data.confirmedRequests !== 2) throw new BadInput()
    if (!cloud) throw new StudyError('Ollama Cloud 설정을 확인해 주세요.')
    const change = store.review(id).changes.find((c) => c.conceptId === concept)
    if (
      !change ||
      change.state !== 'pending' ||
      !['waiting', 'failed'].includes(change.preparation)
    )
      throw new StudyError('설명 준비 상태를 다시 확인해 주세요.')
    startFeedback(id, true, { concept, model: cloud.approve(2) })
    return store.review(id)
  },
  imports({ imports, local, cloud }, data) {
    fields(data)
    return {
      cloud: !!cloud,
      local: local.status(),
      jobs: imports.list(),
    }
  },
  import({ imports }, data) {
    return imports.start(upload(data))
  },
  estimate(_context, data) {
    const input = upload(data)
    return { requests: estimate(sectionsOf(input.source), input.workbook) }
  },
  importDirect({ store }, data) {
    const result = buildDirect(upload(data, true))
    if (result.status === 'held') throw new StudyError(directIssueMessage(result.issues))
    store.install(result.lesson)
    return { lesson: result.lesson.id }
  },
  removeImport({ store }, data) {
    fields(data, 'id', 'attempt')
    store.imports.remove(text(data.id), index(data.attempt))
    return { removed: true }
  },
  removalSummary({ store }, data) {
    fields(data, 'lesson')
    return store.removal(text(data.lesson))
  },
  removeLesson({ store }, data) {
    fields(data, 'lesson', 'attempts', 'versions', 'draft')
    if (typeof data.draft !== 'boolean') throw new BadInput()
    store.remove(text(data.lesson), {
      attempts: index(data.attempts),
      versions: index(data.versions),
      draft: data.draft,
    })
    return { removed: true }
  },
  place({ store }, data) {
    fields(data, 'lesson', 'concept')
    return { place: store.place(text(data.lesson), text(data.concept)) }
  },
  importPreview({ imports }, data) {
    fields(data, 'id')
    return imports.preview(text(data.id))
  },
  importSource({ imports }, data) {
    fields(data, 'id')
    const { source, course, chapter, workbook } = imports.original(text(data.id))
    return { course, chapter, workbook, name: source.name, text: source.text }
  },
  cancelImport({ imports }, data) {
    fields(data, 'id', 'attempt')
    return imports.cancel(text(data.id), index(data.attempt))
  },
  retryImport({ imports }, data) {
    fields(data, 'id', 'attempt')
    return imports.retry(text(data.id), index(data.attempt))
  },
  demo({ store }, data) {
    fields(data)
    store.install(chemistry)
    return store.library()
  },
  backup({ store }, data) {
    fields(data)
    return store.backup()
  },
  library({ store }, data) {
    fields(data)
    return store.library()
  },
  start({ store }, data) {
    if (data && typeof data === 'object' && Object.hasOwn(data, 'concept')) {
      fields(data, 'lesson', 'concept')
      return store.start(text(data.lesson), text(data.concept))
    }
    fields(data, 'lesson')
    return store.start(text(data.lesson))
  },
  startReview({ store }, data) {
    fields(data, 'lesson', 'concept', 'fresh')
    if (typeof data.fresh !== 'boolean') throw new BadInput()
    return store.startReview(text(data.lesson), text(data.concept), data.fresh)
  },
  generateReview({ store, cloud, currentModel, signal }, data) {
    fields(data, 'lesson', 'concept', 'provider', 'confirmed', 'confirmedRequests')
    if (
      data.confirmed !== true ||
      data.confirmedRequests !== 3 ||
      !(data.provider === 'cloud' || data.provider === 'local')
    )
      throw new BadInput()
    const model = data.provider === 'cloud' ? cloud?.approve(3) : currentModel()
    if (!model) throw new StudyError('선택한 AI를 사용할 수 없어요. 설정을 확인해 주세요.')
    return store.generateReview(text(data.lesson), text(data.concept), model, signal)
  },
  history({ store }, data) {
    fields(data, 'lesson')
    return store.history(text(data.lesson))
  },
  book({ store }, data) {
    fields(data, 'lesson')
    return store.book(text(data.lesson))
  },
  solutions({ store }, data) {
    fields(data, 'lesson')
    return store.solutions(text(data.lesson))
  },
  export({ store }, data) {
    fields(data, 'lesson')
    return store.exportMarkdown(text(data.lesson))
  },
  resume({ store }, data) {
    fields(data, 'id')
    return store.resume(text(data.id))
  },
  retake({ store }, data) {
    fields(data, 'id')
    return store.retake(text(data.id))
  },
  ended({ store }, data) {
    fields(data, 'id')
    return store.ended(text(data.id))
  },
  review({ store }, data) {
    fields(data, 'id')
    return store.review(text(data.id))
  },
  save({ store }, data) {
    if (data && typeof data === 'object' && Object.hasOwn(data, 'questionId')) {
      fields(data, 'id', 'revision', 'cursor', 'questionId', 'answer')
      return store.save(text(data.id), index(data.revision), {
        cursor: index(data.cursor),
        questionId: text(data.questionId),
        answer: response(data.answer),
      })
    }
    fields(data, 'id', 'revision', 'cursor')
    return store.save(text(data.id), index(data.revision), { cursor: index(data.cursor) })
  },
  prepareRevisions({ store, local, startFeedback }, data) {
    fields(data, 'id')
    const id = text(data.id)
    store.result(id)
    if (!local.model) throw new StudyError('먼저 로컬 AI를 연결해 주세요.')
    startFeedback(id, true)
    return store.review(id)
  },
  submit({ store, local, startFeedback }, data) {
    fields(data, 'id', 'revision', 'key')
    const id = text(data.id)
    const result = store.submit(id, index(data.revision), text(data.key))
    if (local.model) startFeedback(id, false)
    return result
  },
  endForSolutions({ store }, data) {
    fields(data, 'id', 'revision')
    return store.endForSolutions(text(data.id), index(data.revision))
  },
  apply({ store }, data) {
    fields(data, 'id', 'concept', 'base', 'previewId')
    return {
      version: store.apply(
        text(data.id),
        text(data.concept),
        index(data.base),
        text(data.previewId),
      ),
    }
  },
  previewRestore({ store }, data) {
    fields(data, 'lesson', 'concept', 'base', 'target')
    return store.previewRestore(
      text(data.lesson),
      text(data.concept),
      index(data.base),
      index(data.target),
    )
  },
  restore({ store }, data) {
    fields(data, 'lesson', 'concept', 'base', 'target')
    return {
      version: store.restore(
        text(data.lesson),
        text(data.concept),
        index(data.base),
        index(data.target),
      ),
    }
  },
  followUp({ store }, data) {
    fields(data, 'id', 'concept')
    return store.followUp(text(data.id), text(data.concept))
  },
  invalidate({ store }, data) {
    fields(data, 'id', 'reason')
    store.invalidate(text(data.id), text(data.reason))
    return { invalidated: true }
  },
} satisfies Record<string, Command>
