import { maxCitationsPerOption } from '../prompts/study.ts'
import { choiceLabels } from './choices.ts'
import { sectionsOf, assign } from './outline.ts'
import { matchesDirectEvidence } from './direct.ts'
import type { Original } from './build.ts'
import type { Question } from './assessment.ts'
import { auditCoverage, citation, intactIndex } from './sources.ts'
import { isDeepStrictEqual } from 'node:util'

export interface Section {
  id: string
  title: string
  source: { location: string; quote: string }
  explanation: string
  rule: string
  enrichment?: { comparison: string; introduction: string }
  followUp?: Question
}

export interface Lesson {
  id: string
  course: string
  chapter: string
  sections: Section[]
  questions: Question[]
  evidence?: {
    source: import('./sources.ts').SourceIndex
    links: import('./sources.ts').CoverageLink[]
    model: string
    policy: string
    originals: Original[]
  }
}

/** Generated lessons bind the citation displayed to the learner and each original to the indexed input. */
export function matchesEvidence(lesson: Lesson) {
  const evidence = lesson.evidence
  if (!evidence) return true
  const { source, links, originals } = evidence
  if (evidence.model === 'direct' || evidence.policy === 'direct/1')
    return matchesDirectEvidence(lesson)
  if (!intactIndex(source) || auditCoverage(source, lesson.sections, links).status !== 'linked')
    return false
  const multi = lesson.sections.length > 1
  const parts = multi ? sectionsOf(source) : []
  if (multi) {
    if (parts.length !== lesson.sections.length || links.length !== source.spans.length)
      return false
    let cursor = 0
    for (const [i, part] of parts.entries()) {
      const section = lesson.sections[i]!
      if (
        part.issue ||
        section.id !== 'c' + part.ordinal ||
        section.rule !== part.text ||
        section.source.quote !== part.text ||
        section.source.location !== source.name + ' · ' + part.location
      )
        return false
      while (cursor < source.spans.length && source.spans[cursor]!.start < part.end) {
        const link = links[cursor]!
        if (link.conceptId !== section.id || link.spanId !== source.spans[cursor]!.id) return false
        cursor++
      }
    }
    if (cursor !== source.spans.length) return false
  } else if (lesson.sections.some((s) => !isDeepStrictEqual(s.source, citation(source))))
    return false
  const workbook = lesson.questions.filter((q) => q.origin === 'workbook')
  if (workbook.length !== originals.length) return false
  for (const [i, original] of originals.entries()) {
    const q = workbook[i]!
    if (
      (multi && q.conceptId !== 'c' + assign(parts, original)) ||
      q.number !== original.number ||
      q.prompt !== original.prompt ||
      !isDeepStrictEqual(
        q.options.map((o) => o.text),
        original.options,
      ) ||
      q.verification?.keySource !== (original.key ? 'provided' : 'inferred') ||
      (original.key && q.options[choiceLabels.indexOf(original.key)]?.id !== q.correctId)
    )
      return false
  }
  return [...lesson.questions, ...lesson.sections.flatMap((s) => s.followUp ?? [])].every((q) => {
    const check = q.verification
    const quote = lesson.sections.find((s) => s.id === q.conceptId)?.source.quote
    return (
      check &&
      check.reason.trim() &&
      Array.isArray(check.citations) &&
      check.citations.length === q.options.length &&
      check.citations.every((entry) => {
        const rules = Array.isArray(entry) ? entry : [entry]
        return (
          rules.length > 0 &&
          rules.length <= maxCitationsPerOption &&
          rules.every((c) => typeof c === 'string' && c.trim() && quote?.includes(c))
        )
      })
    )
  })
}
