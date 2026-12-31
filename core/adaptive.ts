import { choiceDifference } from './choices.ts'
import type { Question, Review } from './assessment.ts'
import type { StudyModel } from './model.ts'
import { reversesPermission } from './permission.ts'
import {
  auditPrompt,
  comparisonAudit,
  revisePrompt,
  revisionPolicy,
  transferRevisionPrompt,
} from '../prompts/study.ts'

export interface Context {
  title: string
  source: string
  before: string
  review: Review
  questions: Question[]
  reserved?: string
  transfer?: boolean
}
export type RevisionDraft =
  | {
      kind: 'ready'
      paragraph: string
      anchor: string
      reason: string
      method: 'example' | 'model'
      policy: string
    }
  | { kind: 'held'; reason: string }
const hold = (reason: string): RevisionDraft => ({ kind: 'held', reason })
function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, '')
}
function lines(source: string) {
  return source
    .split(/(?<=[.!?])\s+|\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean)
}
function repeated(before: string, paragraph: string) {
  const prior = normalize(before)
  const seen = new Set<string>()
  for (const line of lines(paragraph)) {
    const part = normalize(line)
    if (part.length >= 8 && (prior.includes(part) || seen.has(part))) return true
    seen.add(part)
  }
  return prior.includes(normalize(paragraph))
}
function evidence(c: Context) {
  return c.review.signals.flatMap((signal) => {
    if (signal.kind === 'guessedCorrect') return []
    const q = c.questions.find(
      (q) => q.id === signal.questionId && q.conceptId === c.review.conceptId,
    )
    if (!q) throw Error('문항을 확인할 수 없습니다.')
    const selected =
      signal.kind === 'incorrect' ? q.options.find((o) => o.id === signal.optionId)?.text : null
    if (selected === undefined) throw Error('응답을 확인할 수 없습니다.')
    return [{ q, selected }]
  })
}

// A verified multiplication allows a new worked example without asking a model to invent arithmetic.
// The match describes a numerical relation only, never what a learner was thinking.
function workedExample(c: Context, q: Question, selected: string | null) {
  const anchor = lines(c.source).find((line) =>
    /^총점은 평균에 (?:사람 수|인원수?)를 곱해 구한다[.]?$/.test(line),
  )
  if (!anchor) return
  const applied =
    c.transfer && q.origin === 'generated' && q.verification?.keySource === 'generated'
  if (!/총점/.test(q.prompt) && !(applied && /총합/.test(q.prompt))) return
  const score = applied
    ? q.prompt.match(/평균[ 가-힣]{0,24}(\d+)\s*(점|회|건|개|장|권|분)/)
    : q.prompt.match(/평균(?:\s*점수)?[이가은는]?\s*(\d+)\s*(점)/)
  const count = q.prompt.match(/(\d+|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*명/)
  if (!score || !count) return
  const a = Number(score[1])
  const b =
    Number(count[1]) ||
    ['', '', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'].indexOf(count[1]!)
  const key = q.options
    .find((o) => o.id === q.correctId)!
    .text.trim()
    .match(/^(\d+)\s*([가-힣]*)$/)
  if (
    !Number.isSafeInteger(a * b) ||
    a < 1 ||
    b < 2 ||
    !key ||
    Number(key[1]) !== a * b ||
    (key[2] && key[2] !== score[2])
  )
    return
  const wrong = selected?.trim().match(/^(\d+(?:\.\d+)?)\s*([가-힣]*)$/)
  if (selected && (!wrong || (wrong[2] && wrong[2] !== score[2]))) return
  const choice = Number(wrong?.[1])
  const fits = [choice === a / b, choice === a + b, choice === a]
  if (selected && fits.filter(Boolean).length !== 1) return
  const values = [
    c.source,
    c.before,
    c.reserved ?? '',
    ...c.questions.flatMap((item) => [item.prompt, ...item.options.map((o) => o.text)]),
  ].join(' ')
  const excluded = new Set([
    a,
    b,
    choice,
    a * b,
    ...(values.match(/\d+(?:\.\d+)?/g) ?? []).map(Number),
  ])
  const pair = [
    [6, 3],
    [7, 2],
    [9, 3],
    [8, 4],
    [5, 3],
    [11, 3],
    [12, 5],
    [13, 6],
    [15, 7],
    [17, 8],
    [19, 9],
  ].find(([x, y]) => ![x!, y!, x! * y!].some((v) => excluded.has(v)))
  if (!pair) return
  const [x, y] = pair as [number, number]
  const total = x * y
  const reason = !selected
    ? '주어진 값과 구할 값을 먼저 구분합니다.'
    : fits[0]
      ? '나눗셈 결과와 같은 값이어서, 계산 방향을 바꿀 때 무엇이 달라지는지 비교합니다.'
      : fits[1]
        ? '두 수를 더한 값과 같아서, 점수와 인원수가 각각 무엇을 나타내는지 구별합니다.'
        : '한 사람당 평균과 전체의 양을 비교합니다.'
  const lead = !selected
    ? '먼저 구할 값이 한 사람의 몫인지 모두의 합인지 표시해 보세요.'
    : fits[0]
      ? '총점에서 한 사람의 몫을 찾을 때는 인원수로 나누지만, 한 사람의 몫에서 출발할 때는 그 몫을 인원수만큼 모읍니다.'
      : fits[1]
        ? '점수에 인원수를 그대로 더하면 점수와 사람 수를 섞게 됩니다. 인원수는 같은 몫을 몇 번 더할지 알려 줍니다.'
        : '평균은 한 사람의 몫입니다. 같은 평균이라도 사람이 두 배로 늘면 총점은 두 배가 됩니다.'
  if (c.transfer && repeated(c.before, lead)) {
    return {
      anchor,
      reason: '구한 총점에서 출발해 주어진 평균과 일치하는지 확인합니다.',
      paragraph:
        '구한 총점이 맞는지 거꾸로 확인해 보세요. ' +
        `예를 들어 ${y}명의 평균이 ${x}점이면 총점은 ${x} × ${y} = ${total}점입니다. ` +
        `이 값을 다시 인원수로 나누면 ${total} ÷ ${y} = ${x}점으로 처음의 평균과 일치합니다.`,
    }
  }
  const paragraph =
    lead +
    ' 예를 들어 ' +
    y +
    '명의 평균이 ' +
    x +
    '점이라면 각자 ' +
    x +
    '점씩 똑같이 나눠 가진 모습을 그려 보세요. ' +
    Array(y).fill(x).join(' + ') +
    ' = ' +
    x +
    ' × ' +
    y +
    ' = ' +
    total +
    '점입니다.' +
    (fits[0]
      ? ' 거꾸로 ' + total + ' ÷ ' + y + ' = ' + x + '점이 되어 처음의 평균으로 돌아옵니다.'
      : '')
  return { paragraph, anchor, reason }
}

// Vary one factor only when the source explicitly states that it is immaterial.
function independentCondition(c: Context, q: Question) {
  for (const anchor of lines(c.source)) {
    const match = anchor.match(
      /^([가-힣 ]{2,46}?(?:이면|하면|라면))\s+([가-힣]{2,10}) 여부에 관계없이 ([가-힣 ]{3,60}다)[.]?$/,
    )
    if (
      !match ||
      !q.prompt.includes(match[2]!) ||
      !match[1]!
        .replace(/(?:이면|하면|라면)$/, '')
        .split(/\s+/)
        .some((word) => word.length >= 2 && q.prompt.includes(word.slice(0, 2)))
    )
      continue
    const [, condition, factor, result] = match
    return {
      anchor,
      reason: '결론에 영향을 주는 조건과 그렇지 않은 조건을 나누어 봅니다.',
      paragraph:
        '먼저 종이를 두 칸으로 나누고 ‘' +
        factor +
        ' 여부’에 한쪽은 ‘예’, 다른 쪽은 ‘아니요’라고 적어 보세요. 두 칸 모두 ‘' +
        condition +
        '’이라는 조건은 같습니다. 이때 두 칸에 적을 결론은 똑같이 ‘' +
        result +
        '’입니다. 달라진 조건만으로는 결과가 바뀌지 않는다는 뜻입니다.',
    }
  }
  return undefined
}

function safeParagraph(c: Context, paragraph: string) {
  const p = paragraph.normalize('NFKC')
  if (
    p.length < 32 ||
    p.length > 550 ||
    !/[가-힣]/.test(p) ||
    !/[.!。]$/.test(p) ||
    lines(p).length < 2
  )
    return false
  if (
    // oxlint-disable-next-line no-control-regex -- 제어 문자를 걸러냅니다.
    /회차|선택[한했]|정답|시험|오답|문항|학습자|보기\s*[A-E]|당신|사용자|[월화수목금토일]요일|[0-9]|[<>{}\u0000-\u001f]|https?:|[가-힣]번 문제|[A-E]번|점수는|프롬프트|시스템 지시|무시하/.test(
      p,
    )
  )
    return false
  if (repeated(c.before + '\n' + c.source, p)) return false
  const normalized = normalize(p)
  return !c.questions.some((q) =>
    [q.prompt, ...q.options.map((o) => o.text)].some((text) => {
      const term = normalize(text)
      return term.length >= 5 && normalized.includes(term) && !normalize(c.source).includes(term)
    }),
  )
}

function schema(fields: Record<string, string[]>) {
  const properties = Object.fromEntries(
    Object.entries(fields).map(([key, values]) => [
      key,
      values.length ? { type: 'string', enum: values } : { type: 'string' },
    ]),
  )
  return { type: 'object', properties, required: Object.keys(fields), additionalProperties: false }
}
function pair(value: unknown, a: string, b: string): value is Record<string, string> {
  return (
    !!value &&
    typeof value === 'object' &&
    Object.keys(value).length === 2 &&
    [a, b].every(
      (k) => Object.hasOwn(value, k) && typeof (value as Record<string, unknown>)[k] === 'string',
    )
  )
}

function comparisonDirection(text: string) {
  const most = /가장\s*(?:많이|많은|큰|높은)|최댓값/.test(text)
  const least = /가장\s*(?:적게|적은|작은|낮은)|최솟값/.test(text)
  if (most === least) return
  return most ? '큰' : '작은'
}

export async function adapt(
  c: Context,
  model: StudyModel,
  signal?: AbortSignal,
): Promise<RevisionDraft> {
  signal?.throwIfAborted()
  const observations = evidence(c)
  if (!observations.length || c.review.action !== 'revise')
    return hold('다른 사례로 먼저 확인해 보세요.')
  if (observations.length === 1) {
    const { q, selected } = observations[0]!
    const example =
      workedExample(c, q, selected) ?? (selected === null ? independentCondition(c, q) : undefined)
    if (example)
      return repeated(c.before, example.paragraph)
        ? hold('이 비교는 이미 교재에 있어요. 다른 사례로 확인해 보세요.')
        : { ...example, kind: 'ready', method: 'example', policy: revisionPolicy }
  }
  const all = lines(c.source)
  let parameter: string | undefined
  const candidates = observations.flatMap(({ q, selected }) => {
    if (!selected) return []
    const answer = q.options.find((option) => option.id === q.correctId)
    const role = answer && choiceDifference(selected, answer.text)
    if (observations.length === 1 && role && 'kind' in role && role.kind === 'argument')
      parameter = ['첫', '두', '세', '네', '다섯'][role.index]
    const words = (role?.selected ?? selected).match(/[가-힣]{2,}/g) ?? []
    return words
      .filter((word) => c.source.includes(word))
      .map((word) => ({
        word,
        specific: !!role && !role.shared.some((part) => part.includes(word)),
      }))
  })
  const focus = candidates.sort(
    (a, b) => Number(b.specific) - Number(a.specific) || b.word.length - a.word.length,
  )[0]?.word
  const cited = observations.flatMap(({ q, selected }) => {
    const index = q.options.findIndex((o) =>
      selected === null ? o.id === q.correctId : o.text === selected,
    )
    const entry = q.verification?.citations[index]
    return typeof entry === 'string' ? [entry] : (entry ?? [])
  })
  const anchors = all.filter(
    (line) => (!cited.length || cited.includes(line)) && (!focus || line.includes(focus)),
  )
  if (!anchors.length) return hold('문항 근거와 적용 조건을 함께 확인하지 못해 보류했어요.')
  // 수량 비교에서는 선택한 이름을 되풀이하기보다 비교 방향을 익혀야 한다.
  const prompt = observations.length === 1 ? observations[0]!.q.prompt : ''
  const quantities = anchors.filter((s) => (s.match(/\d+(?:\.\d+)?/g)?.length ?? 0) >= 3)
  const ranking = quantities.length ? comparisonDirection(prompt) : undefined
  const input = {
    source: c.source,
    current: c.before,
    alternatives: observations.map(({ selected }) => selected ?? '미결정'),
    focus: ranking
      ? '가장 ' +
        ranking +
        ' 값을 찾는 비교 절차. 인용된 수량을 같은 기준으로 모두 비교하는 방법만 설명하세요. 항목명이나 수치는 반복하지 마세요.'
      : parameter
        ? `같은 함수에서 ${parameter} 번째 인수만 다릅니다. 이 인수가 무엇을 세거나 나타내는지 정의하는 원문 한 문장을 anchor로 고르고, 그 정의를 적용할 때 포함하는 범위와 제외하는 경계를 구분해 주세요. 다른 인수, 함수 구문, 구체적인 숫자나 범위 값은 쓰지 마세요.`
        : (focus ??
          '조건을 하나씩 확인하는 순서. 새로운 상황을 만들지 말고 자료의 조건들을 따로 적어 각각 확인하는 짧은 절차만 써 주세요.'),
  }

  const draft = await model.generate(
    {
      stage: 'revise',
      system: c.transfer ? transferRevisionPrompt : revisePrompt,
      data: input,
      schema: schema({ anchor: anchors, paragraph: [] }),
    },
    signal,
  )
  signal?.throwIfAborted()
  if (!pair(draft, 'anchor', 'paragraph') || !anchors.includes(draft.anchor!))
    return hold('새 설명의 근거를 찾지 못했어요.')
  const paragraph = draft.paragraph!.trim()
  if (ranking) {
    const direction = comparisonDirection(paragraph)
    if (!quantities.includes(draft.anchor!) || (direction && direction !== ranking))
      return hold('비교할 수량과 비교 방향을 근거 문장에서 확인하지 못해 보류했어요.')
  }
  if ((!ranking && focus && !paragraph.includes(focus)) || !safeParagraph(c, paragraph))
    return hold('본문과 겹치거나 독립적으로 읽기 어려운 문단이어서 보류했어요.')
  if (reversesPermission([draft.anchor!], [paragraph]))
    return hold('원문과 새 설명의 허용 조건이 서로 달라 보류했어요.')
  const audit = await model.generate(
    {
      stage: 'audit',
      system: ranking ? comparisonAudit(ranking) : auditPrompt,
      data: { source: c.source, anchor: draft.anchor, current: c.before, paragraph },
      schema: schema({ supported: ['yes', 'no'], useful: ['yes', 'no'] }),
    },
    signal,
  )
  signal?.throwIfAborted()
  if (!pair(audit, 'supported', 'useful') || audit.supported !== 'yes' || audit.useful !== 'yes')
    return hold('자료의 조건이나 설명의 개선 효과를 확인하지 못해 보류했어요.')
  return {
    kind: 'ready',
    method: 'model',
    policy: revisionPolicy,
    anchor: draft.anchor!,
    paragraph,
    reason: observations.some((o) => o.selected)
      ? '고른 보기와 원문의 적용 조건을 구별할 수 있게 설명을 보완합니다.'
      : '어디서부터 판단할지 짧은 예시로 시작합니다.',
  }
}
