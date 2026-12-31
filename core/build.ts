import { createHash, randomUUID } from 'node:crypto'
import { StudyError } from './study-error.ts'
import { ambiguityReason } from './ambiguity.ts'
import { contrastEvidence, disputesSingleAnswer, supportsSolution } from './contrast.ts'
import { choiceLabels, distinctChoices, isChoiceKey, type ChoiceKey } from './choices.ts'
import { comparableChoice, hasFalseEquation, numericChoice, numericReasons } from './arithmetic.ts'
import type { StudyModel } from './model.ts'
import type { Lesson } from './book.ts'
import { revealsAnswer, type Question } from './assessment.ts'
import { citation, intactIndex, type SourceIndex } from './sources.ts'
import {
  caseInstructions,
  maxCitationsPerOption,
  policyVersion,
  prompts,
} from '../prompts/study.ts'

const generatedLabels = choiceLabels.slice(0, 4)
export interface Original {
  number: number
  section?: number
  prompt: string
  options: string[]
  key?: ChoiceKey
  /** 학습자가 문제와 함께 넣은 해설. 모델에 보내지 않는다. */
  note?: string
}
export interface StudyInput {
  course: string
  chapter: string
  source: SourceIndex
  workbook: Original[]
}
export type Issue = {
  code:
    | 'answer_mark'
    | 'ambiguous'
    | 'unreadable'
    | 'too_large'
    | 'malformed'
    | 'key_conflict'
    | 'duplicate'
    | 'generated_conflict'
    | 'generated_evidence'
  section?: number
  number?: number
}
export type Result =
  | { status: 'held'; issues: Issue[]; originals: Original[] }
  | { status: 'ready'; lesson: Lesson }

const fields = {
  teach: ['title', 'explanation', 'comparison', 'introduction'],
  generate: ['prompt', 'result', ...generatedLabels],
  solve: ['key', 'solution', ...choiceLabels],
  verify: ['candidates', 'reason', 'key', 'supported', ...choiceLabels],
} as const
type Stage = keyof typeof fields
type Output<S extends Stage> = {
  [K in (typeof fields)[S][number]]: S extends 'verify'
    ? K extends ChoiceKey | 'candidates'
      ? unknown
      : string
    : string
}
async function request<S extends Stage>(
  model: StudyModel,
  stage: S,
  data: Record<string, unknown>,
  signal?: AbortSignal,
  labels: readonly ChoiceKey[] = generatedLabels,
  extraInstructions = '',
) {
  signal?.throwIfAborted()
  const required = fields[stage].filter((k) =>
    k === 'result'
      ? data.numeric === true
      : !isChoiceKey(k, choiceLabels.length) || labels.includes(k),
  )
  const allowed: Record<string, readonly string[]> = {
    key: [...labels, 'HOLD'],
    supported: ['yes', 'no'],
  }
  const refs = stage === 'verify' ? Object.keys(data.rules as Record<string, string>) : []
  function fieldSchema(k: string) {
    if (allowed[k]) return { type: 'string', enum: allowed[k] }
    if (k === 'candidates')
      return {
        type: 'array',
        items: { type: 'string', enum: labels },
        minItems: 0,
        maxItems: labels.length,
      }
    if (stage === 'verify' && isChoiceKey(k, labels.length))
      return {
        type: 'array',
        items: { type: 'string', enum: [...refs, 'HOLD'] },
        minItems: 1,
        maxItems: maxCitationsPerOption,
      }
    return { type: 'string' }
  }
  const properties = Object.fromEntries(required.map((k) => [k, fieldSchema(k)]))
  const value = await model.generate(
    {
      stage,
      system: prompts[stage](labels, data.numeric === true) + extraInstructions,
      data,
      schema: { type: 'object', properties, required, additionalProperties: false },
    },
    signal,
  )
  signal?.throwIfAborted()
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !Object.hasOwn(properties, key))
  )
    throw new StudyError('모델 출력 필드를 확인할 수 없습니다.')
  const record = value as Record<string, unknown>
  for (const k of required) {
    // 후보나 인용 배열이 빠져도 문항 번호와 함께 보류할 수 있게 solve에서 검사한다.
    if (properties[k]!.type === 'array') continue
    const v = record[k]
    if (
      typeof v !== 'string' ||
      !v.trim() ||
      v.length > 4000 ||
      (allowed[k] && !allowed[k].includes(v))
    )
      throw new StudyError('모델 출력에 잘못된 값이 있습니다.')
  }
  return value as Output<S>
}

function numbers(value: string) {
  return value.normalize('NFKC').match(/\d+(?:\.\d+)?/g) ?? []
}
// 원문은 그대로 두고 새 문항을 대조할 때만 표기 차이를 제거한다.
export function promptIdentity(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{Cf}“”‘’"']/gu, '')
    .replace(/(?<!\d)[,.!?。]|[,.!?。](?!\d)/gu, '')
}
function scenario(value: string) {
  return [...new Set([...numbers(value), ...(value.match(/[월화수목금토일]요일/g) ?? [])])]
    .sort()
    .join('|')
}
function fragment(value: string) {
  return (
    /(?:key|supported|solution|candidates|[A-E])"\s*:|}\s*{/.test(value) || hasFalseEquation(value)
  )
}
function stem(value: string, options: string[]) {
  const lines = value.trim().split(/\r?\n/)
  if (
    lines.length > 4 &&
    generatedLabels.every((k, i) => {
      const match = lines
        .at(i - 4)!
        .trim()
        .match(/^([A-E])[.:)]\s*(.+)$/)
      return match?.[1] === k && match[2] === options[i]?.trim()
    })
  )
    lines.splice(-4)
  const result = lines.join('\n').trim()
  return /(?:^|\n)\s*[A-E][.:)]\s*.+/m.test(result) ? '' : result
}

export function editionId({ course, chapter, source, workbook }: StudyInput, model: string) {
  // Direct editions are rebuilt on validation. Keep their original hash independent of AI changes.
  const policy = model === 'direct' ? 'ko-KR/5' : policyVersion
  return createHash('sha256')
    .update(JSON.stringify([course, chapter, source.name, source.hash, workbook, policy, model]))
    .digest('hex')
}
function numberedRules(lines: string[]) {
  return Object.fromEntries(
    lines
      .flatMap((line) => line.trim().split(/(?<=[.!?])\s+/))
      .map((line, i) => [String(i + 1), line]),
  )
}

export async function buildLesson(
  input: StudyInput,
  model: StudyModel,
  signal?: AbortSignal,
): Promise<Result> {
  signal?.throwIfAborted()
  const { course, chapter, source, workbook } = structuredClone(input)
  const hold = (...issues: Issue[]): Result => ({ status: 'held', issues, originals: workbook })
  if (
    !course.trim() ||
    !chapter.trim() ||
    !source.text.trim() ||
    !source.spans.length ||
    !intactIndex(source)
  )
    return hold({ code: 'malformed' })
  if (source.spans.some((s) => s.status === 'unreadable')) return hold({ code: 'unreadable' })
  if (Buffer.byteLength(source.text) > 6000 || workbook.length > 30)
    return hold({ code: 'too_large' })
  const issues: Issue[] = []
  const seen = new Set<number>()
  for (const q of workbook) {
    if (
      !Number.isSafeInteger(q.number) ||
      q.number < 1 ||
      seen.has(q.number) ||
      !q.prompt.trim() ||
      !distinctChoices(q.options) ||
      (q.key !== undefined && !isChoiceKey(q.key, q.options.length))
    )
      issues.push({ code: 'malformed', number: q.number })
    else if ([q.prompt, ...q.options].some(revealsAnswer))
      issues.push({ code: 'answer_mark', number: q.number })
    else if (Buffer.byteLength(JSON.stringify({ ...q, note: undefined })) > 3200)
      issues.push({ code: 'too_large', number: q.number })
    else if (ambiguityReason(q.prompt, q.options, q.key, q.note))
      issues.push({ code: 'ambiguous', number: q.number })
    seen.add(q.number)
  }
  if (issues.length) return hold(...issues)
  const evidence = { source: source.text }
  const rules = numberedRules(source.spans.map((s) => s.text))
  const teach = await request(model, 'teach', evidence, signal)
  const known = new Set(numbers(source.text))
  if (Object.values(teach).some((s) => fragment(s) || numbers(s).some((n) => !known.has(n))))
    return hold({ code: 'malformed' })
  const context = { ...evidence, explanation: teach.explanation }
  const conceptId = 'c1'
  const promptsSeen = workbook.map((q) => q.prompt)
  const numeric = workbook.at(-1)?.options.every(numericChoice)
  const { fresh, solve } = questionBuilder({
    model,
    signal,
    context,
    rules,
    conceptId,
    promptsSeen,
    numeric,
    issues,
  })
  const questions: Question[] = []
  for (const q of workbook) {
    const parsed = await solve(q, 'workbook', 'w' + q.number)
    if (parsed) questions.push(parsed)
  }
  if (issues.length) return hold(...issues)
  if (!workbook.length) {
    const generated = await fresh(1)
    if (!generated) return hold(issues[0] ?? { code: 'duplicate' })
    const first = await solve(generated, 'generated', 'practice')
    if (!first) return hold(...issues)
    questions.push(first)
  }
  const transfer = await fresh(1)
  if (!transfer) return hold(issues[0] ?? { code: 'duplicate' })
  const followUp = await solve(transfer, 'generated', 'transfer')
  if (!followUp) return hold(...issues)
  const id = editionId({ course, chapter, source, workbook }, model.name)
  const rule = source.text
  const section = {
    id: conceptId,
    title: teach.title,
    rule,
    explanation: teach.explanation,
    source: citation(source),
    enrichment: { comparison: teach.comparison, introduction: teach.introduction },
    followUp,
  }
  const links = source.spans.map((s) => ({
    spanId: s.id,
    conceptId,
    quote: s.text,
    excerpt: s.text,
  }))
  return {
    status: 'ready',
    lesson: {
      id,
      course,
      chapter,
      sections: [section],
      questions,
      evidence: { source, links, originals: workbook, policy: policyVersion, model: model.name },
    },
  }
}

function caseScenario(value: string) {
  return scenario(
    value.normalize('NFKC').replace(/\d+(?:\.\d+)?/g, (n) =>
      n
        .replace(/^0+(?=\d)/, '')
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, ''),
    ),
  )
}

// 띄어쓰기와 수치를 바꿔도 알아보도록 인접한 두 글자씩 비교한다.
export function similarStem(a: string, b: string) {
  const pairs = (s: string) => {
    const text = promptIdentity(s).replace(/\d+(?:\.\d+)?|[월화수목금토일]요일/g, '#')
    return new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)))
  }
  const left = pairs(a)
  const right = pairs(b)
  const overlap = [...left].filter((pair) => right.has(pair)).length
  return overlap > 0 && 2 * overlap >= 0.8 * (left.size + right.size)
}

export async function generateCase(
  lesson: Lesson,
  concept: string,
  prior: readonly Question[],
  model: StudyModel,
  signal?: AbortSignal,
): Promise<Question> {
  signal?.throwIfAborted()
  const section = lesson.sections.find((s) => s.id === concept)
  const source = section?.source.quote
  if (!section || !source?.trim())
    throw new StudyError('새 문제에 필요한 절의 원문을 확인해 주세요.')
  const base = lesson.questions.filter((q) => q.conceptId === concept)
  if (section.followUp) base.push(section.followUp)
  const promptsSeen = [...base, ...prior.filter((q) => q.conceptId === concept)].map(
    (q) => q.prompt,
  )
  const issues: Issue[] = []
  const { fresh, solve } = questionBuilder({
    model,
    signal,
    context: { source },
    rules: numberedRules(source.split(/[\r\n\f]+/).filter((s) => s.trim())),
    conceptId: concept,
    promptsSeen,
    numeric: base.at(-1)?.options.every((o) => numericChoice(o.text)),
    issues,
    casePrior: promptsSeen.slice(-3),
  })
  const draft = await fresh(1)
  if (!draft && !issues.length)
    throw new StudyError('기존 문제와 겹치거나 보기 형식을 확인할 수 없어 새 문제를 보류했어요.')
  const question = draft && (await solve(draft, 'generated', 'case-' + randomUUID()))
  if (!question)
    throw new StudyError(
      '새 문제의 정답이 하나인지, 원문 근거와 풀이가 맞는지 확인할 수 없어 보류했어요.',
    )
  return question
}

function questionBuilder({
  model,
  signal,
  context,
  rules,
  conceptId,
  promptsSeen,
  numeric,
  issues,
  casePrior,
}: {
  model: StudyModel
  signal: AbortSignal | undefined
  context: { source: string; explanation?: string }
  rules: Record<string, string>
  conceptId: string
  promptsSeen: string[]
  numeric: boolean | undefined
  issues: Issue[]
  casePrior?: string[]
}) {
  const fresh = async (number: number): Promise<Original | null> => {
    const raw = await request(
      model,
      'generate',
      {
        source: context.source,
        ...(numeric ? { numeric: true } : {}),
        prior: promptsSeen.slice(-3),
        avoid: promptsSeen.slice(-3).map(scenario),
      },
      signal,
      generatedLabels,
      casePrior ? caseInstructions.generate : '',
    )
    const options = generatedLabels.map((label) => raw[label])
    const prompt = stem(raw.prompt, options)
    const identifyScenario = casePrior ? caseScenario : scenario
    const facts = identifyScenario(prompt)
    const identity = promptIdentity(prompt)
    if (
      !identity ||
      !distinctChoices(options) ||
      Object.values(raw).some((s) => fragment(s) || revealsAnswer(s)) ||
      promptsSeen.some(
        (p) =>
          promptIdentity(p) === identity ||
          (facts && identifyScenario(p) === facts) ||
          (casePrior && similarStem(p, prompt)),
      )
    )
      return null
    if (ambiguityReason(prompt, options)) {
      issues.push({ code: 'ambiguous' })
      return null
    }
    promptsSeen.push(prompt)
    if (numeric) {
      // The proposed result stays here. Neither independent request gets the draft key.
      const key = generatedLabels.find(
        (_, i) => comparableChoice(options[i]!) === comparableChoice(raw.result),
      )
      if (!key || !options.every(numericChoice)) {
        issues.push({ code: 'generated_conflict' })
        return null
      }
      return { number, prompt, options, key }
    }
    return { number, prompt, options }
  }
  async function solve(
    q: Original,
    origin: 'workbook' | 'generated',
    id: string,
  ): Promise<Question | null> {
    const labels = choiceLabels.slice(0, q.options.length)
    const contents = {
      prompt: q.prompt,
      options: Object.fromEntries(labels.map((k, i) => [k, q.options[i]])),
    }
    const answer = await request(model, 'solve', { ...context, ...contents }, signal, labels)
    const check = await request(
      model,
      'verify',
      { rules, ...contents, ...(casePrior && { prior: casePrior }) },
      signal,
      labels,
      casePrior ? caseInstructions.verify : '',
    )
    const keyIndex = labels.findIndex((k) => k === answer.key)
    if (
      !Array.isArray(check.candidates) ||
      check.candidates.length !== 1 ||
      (answer.key === check.key && check.candidates[0] !== check.key) ||
      (keyIndex >= 0 && ambiguityReason(q.prompt, q.options, answer.key)) ||
      disputesSingleAnswer(
        answer.solution,
        check.reason,
        labels.map((k) => answer[k]),
        keyIndex,
      )
    ) {
      issues.push(
        origin === 'generated' ? { code: 'ambiguous' } : { code: 'ambiguous', number: q.number },
      )
      return null
    }
    if (
      check.supported !== 'yes' ||
      answer.key === 'HOLD' ||
      answer.key !== check.key ||
      (q.key && q.key !== answer.key)
    ) {
      issues.push(
        origin === 'generated'
          ? { code: 'generated_conflict' }
          : { code: 'key_conflict', number: q.number },
      )
      return null
    }
    const citations = labels.map((k) => {
      const refs = check[k]
      if (
        !Array.isArray(refs) ||
        refs.length < 1 ||
        refs.length > maxCitationsPerOption ||
        !refs.every((ref) => typeof ref === 'string' && Object.hasOwn(rules, ref))
      )
        return []
      return [
        ...new Set(
          Object.keys(rules)
            .filter((id) => refs.includes(id))
            .map((id) => rules[id]!),
        ),
      ]
    })
    if (
      citations.some((refs) => !refs.length) ||
      fragment(check.reason) ||
      Object.values(answer).some(fragment) ||
      labels.some((k, i) => answer[k].trim().normalize() === q.options[i]!.trim().normalize()) ||
      /\n\s*[A-E][.:)]\s*.+/.test(answer.solution) ||
      !supportsSolution(
        answer.solution,
        q.options,
        keyIndex,
        check.reason,
        citations[keyIndex]!,
        q.prompt,
      )
    ) {
      issues.push(
        origin === 'generated'
          ? { code: 'generated_evidence' }
          : { code: 'malformed', number: q.number },
      )
      return null
    }
    const reasons = contrastEvidence(
      q.prompt,
      q.options,
      keyIndex,
      Object.values(rules),
      citations,
      numericReasons(q.options, keyIndex, answer.solution),
    )
    const options = labels.map((_, i) => ({
      id: id + '-' + (i + 1),
      text: q.options[i]!,
      reason: reasons[i]!,
    }))
    return {
      id,
      origin,
      number: q.number,
      conceptId,
      prompt: q.prompt,
      options,
      solution: answer.solution,
      ...(q.note === undefined ? {} : { note: q.note }),
      correctId: options[keyIndex]!.id,
      verification: {
        keySource: origin === 'generated' ? 'generated' : q.key ? 'provided' : 'inferred',
        reason: check.reason,
        citations,
      },
    }
  }
  return { fresh, solve }
}
