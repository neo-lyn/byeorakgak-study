import { ambiguityReason } from './ambiguity.ts'
import { sectionsOf, assign, maxSections, type Part } from './outline.ts'
import {
  buildLesson,
  editionId,
  promptIdentity,
  type StudyInput,
  type Issue,
  type Result,
} from './build.ts'
import { matchesEvidence, type Lesson } from './book.ts'
import { indexText, intactIndex } from './sources.ts'
import type { Question } from './assessment.ts'
import type { StudyModel } from './model.ts'
import { policyVersion } from '../prompts/study.ts'
import { ModelInputLimit, StudyError } from './study-error.ts'

interface Progress {
  start: (part: Part, total: number) => void
  load: (id: string, ordinal: number) => Lesson | undefined
  save: (part: Part, lesson: Lesson) => void
}

export function chapterId(input: StudyInput, model: string) {
  return editionId(input, sectionsOf(input.source).length > 1 ? 'chapter-v1:' + model : model)
}
function generatedPrompts(lesson: Lesson) {
  return [
    ...lesson.questions,
    ...(lesson.sections[0]!.followUp ? [lesson.sections[0]!.followUp] : []),
  ]
    .filter((q) => q.origin !== 'workbook')
    .map((q) => promptIdentity(q.prompt))
}
function bind(q: Question, conceptId: string, number: number): Question {
  const id = q.origin === 'workbook' ? q.id : conceptId + '-' + q.id
  const options = q.options.map((o, i) => ({ ...o, id: id + '-' + (i + 1) }))
  return {
    ...q,
    id,
    options,
    conceptId,
    number,
    correctId: options[q.options.findIndex((o) => o.id === q.correctId)]!.id,
  }
}

function combine(input: StudyInput, parts: Part[], units: Lesson[], model: string): Result {
  const { course, chapter, source, workbook } = input
  const sections: Lesson['sections'] = []
  const questions: Question[] = []
  const links: NonNullable<Lesson['evidence']>['links'] = []

  let nextNumber = Math.max(0, ...workbook.map((q) => q.number))
  let cursor = 0
  for (const [i, part] of parts.entries()) {
    const unit = units[i]!
    const section = unit.sections[0]!
    const id = 'c' + part.ordinal

    sections.push({
      ...section,
      id,
      source: { location: source.name + ' · ' + part.location, quote: part.text },
      rule: part.text,
      ...(section.followUp ? { followUp: bind(section.followUp, id, 1) } : {}),
    })
    for (const q of unit.questions)
      questions.push(bind(q, id, q.origin === 'workbook' ? q.number : ++nextNumber))
    while (cursor < source.spans.length && source.spans[cursor]!.start < part.end) {
      const line = source.spans[cursor++]!
      links.push({ spanId: line.id, quote: line.text, conceptId: id, excerpt: line.text })
    }
  }
  const order = new Map(workbook.map((q, i) => [q.number, i]))
  questions.sort((a, b) => (order.get(a.number) ?? Infinity) - (order.get(b.number) ?? Infinity))
  const lesson: Lesson = {
    course,
    chapter,
    id: chapterId(input, model),
    sections,
    questions,
    evidence: { model, source, links, policy: policyVersion, originals: workbook },
  }
  if (!matchesEvidence(lesson)) throw new StudyError('원문과 절의 연결을 확인할 수 없어요.')
  return { status: 'ready', lesson }
}
export async function buildChapter(
  input: StudyInput,
  model: StudyModel,
  signal?: AbortSignal,
  progress?: Progress,
): Promise<Result> {
  signal?.throwIfAborted()
  const snapshot = structuredClone(input)
  const { course, chapter, source, workbook } = snapshot
  const parts = sectionsOf(source)
  const invalid = (code: Issue['code']): Result => ({
    status: 'held',
    issues: [{ code }],
    originals: workbook,
  })
  if (!intactIndex(source) || new Set(workbook.map((q) => q.number)).size !== workbook.length)
    return invalid('malformed')
  if (parts.length > maxSections || workbook.length > 30) return invalid('too_large')
  const routes = workbook.map((q) => assign(parts, q))
  if (routes.includes(undefined)) return invalid('malformed')
  if (parts.length === 1 && parts[0]?.issue)
    return invalid(Buffer.byteLength(source.text) > 6000 ? 'too_large' : 'unreadable')
  if (parts.length <= 1) return buildLesson(snapshot, model, signal)
  const issues: Issue[] = []
  // Check the entire workbook before a paid request or a cached section can be used.
  for (const [i, q] of workbook.entries()) {
    if (ambiguityReason(q.prompt, q.options, q.key, q.note))
      issues.push({ code: 'ambiguous', number: q.number, section: routes[i]! })
  }
  if (issues.length) return { status: 'held', issues, originals: workbook }
  const units: Lesson[] = []
  const prompts = new Set(workbook.map((q) => promptIdentity(q.prompt)))
  for (const part of parts) {
    signal?.throwIfAborted()
    progress?.start(part, parts.length)
    if (part.issue) {
      issues.push({
        section: part.ordinal,
        code: Buffer.byteLength(part.text) > 6000 ? 'too_large' : 'unreadable',
      })
      continue
    }
    // Page separators remain in the original citation. A boundary is not a blank page in the isolated model input.
    const text = part.text.replace(/\f\s*$/, '')
    const unit = {
      course,
      chapter,
      source: indexText(source.name, Buffer.from(text)),
      workbook: workbook.filter((_, i) => routes[i] === part.ordinal).map(({ section, ...q }) => q),
    }
    const id = editionId(unit, model.name)
    const cached = progress?.load(id, part.ordinal)
    let result: Result
    if (cached && !generatedPrompts(cached).some((p) => prompts.has(p)))
      result = { status: 'ready', lesson: cached }
    else
      try {
        result = await buildLesson(unit, model, signal)
      } catch (error) {
        if (!(error instanceof ModelInputLimit)) throw error
        issues.push({ section: part.ordinal, code: 'too_large' })
        continue
      }
    signal?.throwIfAborted()
    if (result.status === 'held') {
      issues.push(...result.issues.map((issue) => ({ ...issue, section: part.ordinal })))
      continue
    }
    if (
      result.lesson.id !== id ||
      !matchesEvidence(result.lesson) ||
      result.lesson.evidence?.source.text !== text
    )
      throw new StudyError('저장된 절을 검증할 수 없어요.')
    const generated = generatedPrompts(result.lesson)
    if (generated.some((prompt) => prompts.has(prompt))) {
      issues.push({ section: part.ordinal, code: 'duplicate' })
      continue
    }
    generated.forEach((prompt) => prompts.add(prompt))
    progress?.save(part, result.lesson)
    units.push(result.lesson)
  }
  if (issues.length) return { status: 'held', issues, originals: workbook }
  return combine(snapshot, parts, units, model.name)
}
