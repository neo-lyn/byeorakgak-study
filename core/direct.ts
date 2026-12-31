import { isDeepStrictEqual } from 'node:util'
import type { Lesson } from './book.ts'
import { choiceLabels, distinctChoices, isChoiceKey } from './choices.ts'
import { hasDirectV1Mark, revealsAnswer, type Question } from './assessment.ts'
import { editionId, type Issue, type Result, type StudyInput } from './build.ts'
import { assign, maxSections, sectionsOf } from './outline.ts'
import { intactIndex, type CoverageLink } from './sources.ts'
import { ambiguityReason } from './ambiguity.ts'
import { maxDirectQuestions } from './notes.ts'

export function buildDirect(input: StudyInput): Result {
  return assembleDirect(input, 'import')
}

// 신규 입력의 보류 기준이 바뀌어도 direct/1 저장본은 당시 형식으로 원문 전체와 대조한다.
export function matchesDirectEvidence(lesson: Lesson) {
  const { course, chapter, evidence } = lesson
  if (!evidence || evidence.model !== 'direct' || evidence.policy !== 'direct/1') return false
  const { source, originals } = evidence
  const rebuilt = assembleDirect({ course, chapter, source, workbook: originals }, 'verify')
  return rebuilt.status === 'ready' && isDeepStrictEqual(lesson, rebuilt.lesson)
}

function assembleDirect(input: StudyInput, purpose: 'import' | 'verify'): Result {
  const { course, chapter, source, workbook } = structuredClone(input)
  const hold = (...issues: Issue[]): Result => ({ status: 'held', originals: workbook, issues })
  if (!course.trim() || !chapter.trim() || !intactIndex(source)) return hold({ code: 'malformed' })
  const parts = sectionsOf(source)
  if (parts.length > maxSections || workbook.length > maxDirectQuestions)
    return hold({ code: 'too_large' })
  const issues: Issue[] = []
  const links: CoverageLink[] = []
  let cursor = 0
  const sections = parts.map(({ ordinal, title, text, location, end }) => {
    const id = 'c' + ordinal
    let readable = true
    let body = false
    while (cursor < source.spans.length && source.spans[cursor]!.start < end) {
      const span = source.spans[cursor++]!
      readable &&= span.status === 'readable'
      body ||= span.kind !== 'heading'
      links.push({ spanId: span.id, conceptId: id, quote: span.text, excerpt: span.text })
    }
    if (!readable || !body) issues.push({ code: 'unreadable', section: ordinal })
    return {
      id,
      title,
      rule: text,
      explanation: text,
      source: { location: source.name + ' · ' + location, quote: text },
    }
  })
  const questions: Question[] = []
  const seen = new Set<number>()
  for (const q of workbook) {
    const { number, prompt, key } = q
    const section = assign(parts, q)
    if (!key) issues.push({ code: 'key_conflict', number })
    else if (
      !section ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      seen.has(number) ||
      !prompt.trim() ||
      !isChoiceKey(key, q.options.length) ||
      !distinctChoices(q.options)
    )
      issues.push({ code: 'malformed', number })
    else if (purpose === 'import' && ambiguityReason(prompt, q.options, key, q.note))
      issues.push({ code: 'ambiguous', number })
    else if ([prompt, ...q.options].some(purpose === 'verify' ? hasDirectV1Mark : revealsAnswer))
      issues.push({ code: 'answer_mark', number })
    else {
      const id = 'w' + number
      const options = q.options.map((text, i) => ({ id: id + '-' + (i + 1), text, reason: '' }))
      const note = q.note?.trim()
      questions.push({
        id,
        number,
        prompt,
        origin: 'workbook',
        conceptId: 'c' + section,
        options,
        correctId: options[choiceLabels.indexOf(key)]!.id,
        solution: note || '정답표의 답은 ' + key + '예요. 함께 넣은 해설은 없어요.',
        ...(note ? { note } : {}),
        verification: { keySource: 'provided', reason: '', citations: [] },
      })
    }
    seen.add(number)
  }
  if (issues.length) return hold(...issues)
  return {
    status: 'ready',
    lesson: {
      id: editionId(input, 'direct'),
      course,
      chapter,
      sections,
      questions,
      evidence: { model: 'direct', policy: 'direct/1', source, links, originals: workbook },
    },
  }
}
