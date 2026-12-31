import { test } from 'node:test'
import assert from 'node:assert/strict'
import { indexText } from '../core/sources.ts'
import { StudyStore } from '../adapters/study-store.ts'
import type { StudyModel, ModelRequest } from '../core/model.ts'
import { buildLesson, promptIdentity, type StudyInput } from '../core/build.ts'
import { buildDirect } from '../core/direct.ts'
import { cases } from '../evals/cases.ts'
import { matchesEvidence } from '../core/book.ts'

const text = '기본 대출은 7일이다.\n반납일이 휴관일이면 다음 개관일에 반납한다.'
const index = (s: string) => indexText('규정.md', new TextEncoder().encode(s))
const question = {
  number: 7,
  prompt: '일요일은 휴관이고 월요일에 엽니다. 일요일 만기인 책의 반납일은?',
  options: ['토요일', '일요일', '월요일', '화요일'],
  key: 'C' as const,
}
const source: StudyInput = {
  course: '자료실',
  chapter: '반납',
  source: index(text),
  workbook: [question],
}
const teach = {
  title: '휴관일 처리',
  explanation: '도서관에 문이 닫혀 있으면 문을 여는 날을 찾습니다.',
  comparison: '금요일과 토요일이 연속 휴관이면 다음 일요일이 개관일인지 확인합니다.',
  introduction: '반납일을 표시한 뒤 개관 달력을 펼쳐 보세요.',
}
const answer = {
  key: 'C',
  solution: '휴관일인 일요일을 건너뛰면 월요일입니다.',
  A: '반납을 앞당길 근거가 없습니다.',
  B: '휴관일입니다.',
  C: '다음 개관일입니다.',
  D: '개관일 이후입니다.',
}
const generated = {
  prompt: '금요일 만기이고 금·토는 휴관, 일요일은 개관이면 언제 반납하나요?',
  A: '금요일',
  B: '토요일',
  C: '일요일',
  D: '월요일',
}
const transfer = { ...answer, solution: '휴관일을 건너뛰면 일요일에 반납해요.' }
const check = {
  candidates: ['C'],
  key: 'C',
  reason: '가장 가까운 개관일입니다.',
  supported: 'yes',
  A: ['2'],
  B: ['2'],
  C: ['2'],
  D: ['2'],
}
function engine(responses: unknown[]) {
  const calls: ModelRequest[] = []
  const model: StudyModel = {
    name: 'offline-fixture',
    async generate(req) {
      calls.push(req)
      if (!responses.length) throw Error('unexpected call')
      return responses.shift()
    },
  }
  return { model, calls }
}

test('a discount for members cannot become evidence for a non-member by word overlap', async () => {
  const member = '회원은 할인 혜택을 받아 구매한다.'
  const price = '비회원은 정가로 구매한다.'
  const original = {
    ...question,
    prompt: '비회원의 결제 방법은?',
    options: ['할인가로 구매', '결제 보류', '할인 없이 정가로 구매', '할인한다'],
  }
  const solved = { ...answer, solution: '비회원이라 할인을 받지 않고 정가로 구매해요.' }
  const verified = { ...check, A: ['1'], reason: '비회원에게는 정가가 적용돼요.' }
  const [A, B, C, D] = original.options
  const { model } = engine([
    teach,
    solved,
    verified,
    { A, B, C, D, prompt: '회원이 아닌 손님의 구매 가격은?' },
    solved,
    verified,
  ])
  const result = await buildLesson(
    { ...source, source: index(member + ' ' + price), workbook: [original] },
    model,
  )
  if (result.status !== 'ready') assert.fail()
  const q = result.lesson.questions[0]!
  assert.ok(q.options[2]!.reason.includes(price))
  assert.ok(!q.options[2]!.reason.includes(member))
  assert.ok(!q.options[3]!.reason.includes(member))
})

test('each cited condition must be reflected without reversing the independent reasoning', async () => {
  const input = cases[1]!.input
  const ban = '다른 사람의 예약이 있는 책은 연장할 수 없다.'
  const day = '반납일이 휴관일이면 예약 여부에 관계없이 다음 개관일에 반납한다.'
  const verified = {
    candidates: ['B'],
    key: 'B',
    supported: 'yes',
    reason: '예약 때문에 연장이 불가하고 휴관일이므로 월요일에 반납해요.',
    A: ['3'],
    B: ['3', '2', '3'],
    C: ['2'],
    D: ['3'],
  }
  const closed = '일요일은 휴관이라 다음 개관일인 월요일에 반납해요.'
  const valid = '예약자가 있어 연장할 수 없어요. ' + closed
  const run = async (solution: string, reason = verified.reason) => {
    const { model } = engine([
      teach,
      { ...answer, key: 'B', solution },
      { ...verified, reason },
      generated,
      { ...answer, solution: '휴관일이 끝난 일요일에 반납해요.' },
      { ...check, A: ['3'], B: ['3'], C: ['3'], D: ['3'] },
    ])
    return buildLesson(input, model)
  }
  for (const solution of [
    closed,
    '예약 여부와 관계없이 ' + closed,
    '예약자가 있어 연장할 수 없어요.',
    '예약자가 있어도 연장이 가능해요. ' + closed,
    '예약자가 있어 연장할 수 있어요. ' + closed,
    '예약자가 없어서 연장할 수 없어요. ' + closed,
    valid + ' 따라서 정답은 7일 연장 신청입니다.',
    valid + ' 월요일에 반납하는 것은 아니에요.',
    valid + ' 월요일에는 반납하지 않아요.',
    valid + ' 연장 없이 월요일에 반납하지 않습니다.',
  ])
    assert.equal((await run(solution)).status, 'held', solution)
  assert.equal((await run(valid, '정답은 C입니다.')).status, 'held')
  for (const solution of [
    valid,
    '누군가 예약해 둔 책이라 기간을 늘릴 수 없어요. 일요일에 문을 닫으니 다음 개관일인 월요일에 돌려줘요.',
    '다른 사람의 예약으로 연장은 안 돼요. 일요일이 휴관이면 연장 없이 다음 개관일인 월요일에 반납합니다.',
    '예약된 도서는 연장이 불가능해요. 월요일이 다음 개관일이라 그날 반납하면 돼요.',
    valid + ' 7일 연장 신청이 아니라 연장 없이 월요일에 반납하는 게 맞아요.',
  ]) {
    const result = await run(solution)
    if (result.status !== 'ready') assert.fail(solution)
    const q = result.lesson.questions[0]!
    assert.deepEqual(q.verification!.citations[1], [ban, day])
    assert.deepEqual(q.options[1]!.reason.match(/“[^”]*”/g), ['“' + ban + '”', '“' + day + '”'])
    assert.ok(matchesEvidence(result.lesson))
    for (const invalid of [[], [ban, '위조'], [day, '']]) {
      q.verification!.citations[1] = invalid
      assert.equal(matchesEvidence(result.lesson), false)
    }
  }
})

test('the displayed conclusion cannot contradict the key or the blind reason', async () => {
  for (const solution of [
    '정답은 B입니다.',
    '월요일이 아닙니다.',
    '따라서 화요일입니다.',
    'C는 오답이에요.',
    'C가 정답은 아닙니다.',
  ]) {
    const { model } = engine([
      teach,
      { ...answer, solution: answer.solution + ' ' + solution },
      check,
      generated,
      transfer,
      check,
    ])
    assert.equal((await buildLesson(source, model)).status, 'held', solution)
  }
})

test('matching rule vocabulary alone cannot replace the verified outcome', async () => {
  for (const solution of ['휴관일을 확인했어요.', '다음 개관일에 반납할 수 없어요.']) {
    const { model } = engine([
      teach,
      { ...answer, solution },
      { ...check, reason: '월요일에 반납해요.' },
      generated,
      transfer,
      check,
    ])
    assert.equal((await buildLesson(source, model)).status, 'held', solution)
  }
})

test('a different action in a polite ending still contradicts the selected option', async () => {
  const original = { ...question, options: question.options.map((day) => day + '에 반납한다.') }
  const { model } = engine([
    teach,
    { ...answer, solution: answer.solution + ' 그러므로 화요일에 반납합니다.' },
    check,
    generated,
    transfer,
    check,
  ])
  assert.equal((await buildLesson({ ...source, workbook: [original] }, model)).status, 'held')
})

test('a premise can mention a distractor, but a mismatched final calculation is held', async () => {
  const example = cases[0]!.input
  const verified = {
    ...check,
    A: ['3'],
    B: ['3'],
    C: ['3'],
    D: ['3'],
    reason: '평균에 사람 수를 곱하면 40점이에요.',
  }
  const follow = {
    result: '40점',
    prompt: '다섯 명의 평균이 8점이면 총점은?',
    A: '35점',
    B: '39점',
    C: '40점',
    D: '45점',
  }
  const run = async (solution: string) => {
    const { model } = engine([
      teach,
      { ...answer, solution },
      verified,
      follow,
      { ...answer, solution: '8 × 5 = 40점입니다.' },
      verified,
    ])
    return (await buildLesson(example, model)).status
  }
  assert.equal(await run('평균은 10점입니다. 총점은 10 × 4 = 40점이에요.'), 'ready')
  assert.equal(await run('평균과 사람 수를 더하면 10 + 4 = 14점이에요.'), 'held')
  assert.equal(
    await run('평균에 인원수를 곱하면 10 × 4 = 40점이에요. 따라서 정답은 10점입니다.'),
    'held',
  )
})

test('a private note survives storage verbatim, outside the model budget and exam', async (t) => {
  const note = '  비공개 설명\n' + '학습자'.repeat(500) + '  '
  const { model, calls } = engine([teach, answer, check, generated, transfer, check])
  const result = await buildLesson({ ...source, workbook: [{ ...question, note }] }, model)
  if (result.status !== 'ready') assert.fail()
  assert.equal(calls.length, 6)
  assert.doesNotMatch(JSON.stringify(calls), /비공개 설명|학습자학습자/)
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(result.lesson)
  assert.equal(store.solutions(result.lesson.id)[0]!.note, note)
  assert.doesNotMatch(JSON.stringify(store.start(result.lesson.id)), /비공개 설명/)
  assert.equal(result.lesson.evidence!.policy, 'ko-KR/9')
})

test('two workbook questions use eight calls and both verifications stay blind', async () => {
  const { model, calls } = engine([teach, answer, check, answer, check, generated, transfer, check])
  const result = await buildLesson(
    {
      ...source,
      workbook: [
        question,
        {
          ...question,
          number: 8,
          prompt: '다른 책도 일요일 만기예요. 월요일 개관이면 언제 돌려주나요?',
        },
      ],
    },
    model,
  )
  assert.equal(result.status, 'ready')
  assert.equal(calls.length, 8)
  for (const call of calls.filter((c) => c.stage === 'verify'))
    assert.deepEqual(Object.keys(call.data).sort(), ['options', 'prompt', 'rules'])
})

test('source, original order and key are preserved; independent verification receives no proposed solution', async (t) => {
  const { model, calls } = engine([teach, answer, check, generated, transfer, check])
  const result = await buildLesson(source, model)
  assert.equal(result.status, 'ready')
  if (result.status !== 'ready') return
  const { lesson } = result
  const first = lesson.questions[0]!
  assert.deepEqual(
    first.options.map((o) => o.text),
    question.options,
  )
  assert.equal(first.number, 7)
  assert.equal(first.origin, 'workbook')
  assert.equal(first.correctId, first.options[2]?.id)
  assert.equal(lesson.sections[0]?.source.quote, text)
  assert.equal(lesson.sections[0]?.followUp?.origin, 'generated')
  assert.deepEqual(
    calls.map((c) => c.stage),
    ['teach', 'solve', 'verify', 'generate', 'solve', 'verify'],
  )
  assert.doesNotMatch(JSON.stringify(calls[2]!.data), /solution|key|다음 개관일입니다/)
  assert.match(calls[2]!.system, /4개를 넘으면/)
  const schema = calls[2]!.schema.properties as Record<string, unknown>
  assert.deepEqual(schema.candidates, {
    type: 'array',
    items: { type: 'string', enum: ['A', 'B', 'C', 'D'] },
    minItems: 0,
    maxItems: 4,
  })
  for (const label of 'ABCD')
    assert.deepEqual(schema[label], {
      type: 'array',
      items: { type: 'string', enum: ['1', '2', 'HOLD'] },
      minItems: 1,
      maxItems: 4,
    })
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(lesson)
  assert.deepEqual(store.coverage(lesson.id)?.counts, { linked: 2, readable: 2, unreadable: 0 })
  assert.equal(store.book(lesson.id)[0]?.rule, text)
  const draft = store.start(lesson.id)
  store.save(draft.id, 0, { cursor: 0, questionId: first.id, answer: { kind: 'unknown' } })
  store.submit(draft.id, 1, 'test')
  await store.prepareRevisions(
    draft.id,
    engine([
      {
        anchor: '반납일이 휴관일이면 다음 개관일에 반납한다.',
        paragraph:
          '달력에 예정된 반납일을 표시해 보세요. 그날 문이 닫혀 있다면 문을 여는 날이 나올 때까지 한 칸씩 옮깁니다.',
      },
      { supported: 'yes', useful: 'yes' },
    ]).model,
  )
  store.apply(draft.id, 'c1', 1)
  assert.equal(store.coverage(lesson.id)?.status, 'linked')
})

test('a supplied key conflict or ambiguous blind answer holds the original without inventing replacements', async () => {
  for (const status of [{ ...check, key: 'D' }, { ...check, supported: 'no' }, check]) {
    const { model } = engine([teach, answer, status])
    const sheet = status === check ? { ...question, key: 'B' as const } : question
    const result = await buildLesson({ ...source, workbook: [sheet] }, model)
    assert.equal(result.status, 'held')
    if (result.status === 'held') {
      assert.equal(result.issues[0]?.number, 7)
      assert.equal(result.issues[0]?.code, 'key_conflict')
      assert.deepEqual(result.originals, [sheet])
    }
  }
})

test('agreement on a key cannot replace an independent single candidate', async () => {
  for (const candidates of [undefined, [], ['C', 'D'], ['C', 'C'], ['A'], ['E'], 'C', null]) {
    const response = { ...check, candidates }
    if (candidates === undefined) Reflect.deleteProperty(response, 'candidates')
    const { model, calls } = engine([teach, answer, response, generated, transfer, check])
    const result = await buildLesson(source, model)
    assert.equal(result.status, 'held', JSON.stringify(candidates))
    assert.deepEqual(result.issues, [{ code: 'ambiguous', number: 7 }])
    assert.deepEqual(result.originals, [question])
    assert.equal(calls.length, 3)
  }
})

test('an exception can leave two dates plausible until the borrower is identified', async () => {
  const rules = index(text + '\n단, 무인함 이용자는 휴관일에도 만기일에 반납한다.')
  for (const specified of [true, false]) {
    const prompt = (specified ? '무인함을 이용하지 않습니다. ' : '') + question.prompt
    const verified = {
      ...check,
      candidates: specified ? ['C'] : ['B', 'C'],
      reason: specified
        ? '무인함을 쓰지 않아 다음 개관일인 월요일입니다.'
        : '무인함 이용 여부가 빠졌습니다.',
      B: ['3'],
      C: ['2', '3'],
    }
    const solved = { ...answer, solution: '무인함을 쓰지 않아 휴관일 다음 개관일인 월요일입니다.' }
    const next = { ...generated, prompt: '무인함을 쓰지 않습니다. ' + generated.prompt }
    const { model } = engine([teach, solved, verified, next, transfer, check])
    const result = await buildLesson(
      { ...source, source: rules, workbook: [{ ...question, prompt }] },
      model,
    )
    assert.equal(result.status, specified ? 'ready' : 'held')
  }
})

test('an ambiguous generated practice or follow-up stops at verification', async () => {
  for (const workbook of [[], [question]]) {
    const prefix = workbook.length ? [teach, answer, check] : [teach]
    const { model, calls } = engine([
      ...prefix,
      generated,
      transfer,
      { ...check, key: 'HOLD', supported: 'no', candidates: ['A', 'C'] },
    ])
    const result = await buildLesson({ ...source, workbook }, model)
    assert.equal(result.status, 'held')
    assert.deepEqual(result.issues, [{ code: 'ambiguous' }])
    assert.equal(calls.length, prefix.length + 3)
  }
})

test('a single reported candidate cannot override explicit ambiguity in the reasoning', async () => {
  for (const [solved, verified] of [
    [{ ...answer, D: '이 보기도 정답입니다.' }, check],
    [{ ...answer, C: '이 보기는 오답입니다.' }, check],
    [{ ...answer, solution: answer.solution + ' B도 정답입니다.' }, check],
    [answer, { ...check, reason: '예외의 적용 범위에 따라 C와 D 모두 정답입니다.' }],
    [answer, { ...check, reason: '예외의 적용 범위에 따라 B 또는 C가 정답입니다.' }],
    [answer, { ...check, reason: '이 조건만으로는 정답을 하나로 정할 수 없습니다.' }],
  ]) {
    const { model } = engine([teach, solved, verified, generated, transfer, check])
    const result = await buildLesson(source, model)
    assert.equal(result.status, 'held')
    assert.deepEqual(result.issues, [{ code: 'ambiguous', number: 7 }])
  }
  const solved = { ...answer, D: '이 보기도 정답은 아닙니다.', C: '다시 계산해도 정답입니다.' }
  const verified = {
    ...check,
    reason: 'C와 D 모두 정답인 것은 아닙니다. 월요일이 다음 개관일입니다.',
  }
  const { model } = engine([teach, solved, verified, generated, transfer, check])
  assert.equal((await buildLesson(source, model)).status, 'ready')
})

test('a list following the answer label counts only when asserted', async () => {
  for (const reason of ['정답은 A와 C가 아닙니다.', '정답은 3번과 4번이 아닙니다.']) {
    const { model } = engine([teach, answer, { ...check, reason }, generated, transfer, check])
    assert.equal((await buildLesson(source, model)).status, 'held', reason)
  }
  for (const reason of [
    '정답은 A와 B입니다.',
    '정답은 C 또는 B예요.',
    '정답: C, D',
    '정답은 3번과 4번입니다.',
  ]) {
    const { model } = engine([teach, answer, { ...check, reason }, generated, transfer, check])
    const result = await buildLesson(source, model)
    assert.equal(result.status, 'held', reason)
    assert.deepEqual(result.issues, [{ code: 'ambiguous', number: 7 }], reason)
  }
  for (const reason of [
    '정답은 A와 B가 아닙니다.',
    '정답은 A가 아니라 C입니다.',
    '정답은 C입니다.',
  ]) {
    const { model } = engine([teach, answer, { ...check, reason }, generated, transfer, check])
    assert.equal((await buildLesson(source, model)).status, 'ready', reason)
  }
})

test('a negative question can have three true statements and a single answer', async () => {
  const workbook = [
    {
      ...question,
      prompt: '일요일은 휴관이고 월요일은 개관입니다. 일요일 만기인 책에 대해 옳지 않은 설명은?',
      options: [
        '기본 대출 기간은 7일이다',
        '일요일은 휴관일이다',
        '일요일에 반납한다',
        '월요일이 다음 개관일이다',
      ],
    },
  ]
  const solved = {
    ...answer,
    solution: '휴관일에는 다음 개관일로 미루므로 일요일에 반납한다는 설명이 틀렸습니다.',
    A: '옳은 설명입니다.',
    B: '맞습니다.',
    C: '틀린 설명입니다.',
    D: '맞습니다.',
  }
  const verified = { ...check, A: ['1'], reason: solved.solution }
  const { model } = engine([teach, solved, verified, generated, transfer, check])
  assert.equal((await buildLesson({ ...source, workbook }, model)).status, 'ready')
})

test('an inferred key still has to satisfy an exact numerical condition', async () => {
  const workbook = [{ number: 1, prompt: '5보다 큰 수는?', options: ['1', '2', '3', '6'] }]
  const solution = '기준보다 큰 수는 3입니다.'
  const { model } = engine([teach, { ...answer, solution }, { ...check, reason: solution }])
  const rules = index('수를 기준과 비교한다.\n기준보다 큰 수를 찾는다.')
  const result = await buildLesson({ ...source, source: rules, workbook }, model)
  assert.equal(result.status, 'held')
  assert.deepEqual(result.issues, [{ code: 'ambiguous', number: 1 }])
})

test('explicit multi-selection stops before solving workbook and generated questions', async () => {
  const prompt = '옳은 것을 모두 고르시오.'
  for (const workbook of [[{ ...question, prompt }], []]) {
    const { model, calls } = engine([teach, { ...generated, prompt }, answer, check])
    const result = await buildLesson({ ...source, workbook }, model)
    assert.equal(result.status, 'held')
    assert.equal(result.issues[0]?.code, 'ambiguous')
    assert.equal(calls.length, workbook.length ? 0 : 2)
  }
})

test('unreadable material, absent options and oversized input stop before any inference', async () => {
  for (const input of [
    { ...source, source: index(text + '\f') },
    { ...source, workbook: [{ ...question, options: question.options.slice(0, 3) }] },
    { ...source, source: index('가'.repeat(9000)) },
  ]) {
    const { model, calls } = engine([])
    const result = await buildLesson(input, model)
    assert.equal(result.status, 'held')
    assert.equal(calls.length, 0)
  }
})

test('generated practice never masquerades as originals or repeats a prompt', async () => {
  const next = {
    ...generated,
    prompt: '휴관일이 월요일이고 다음 개관일은 일요일입니다. 월요일 만기이면?',
  }
  const { model, calls } = engine([teach, generated, transfer, check, next, transfer, check])
  const result = await buildLesson({ ...source, workbook: [] }, model)
  assert.equal(result.status, 'ready')
  assert.equal(calls.length, 7)
  if (result.status === 'ready') assert.equal(result.lesson.questions[0]?.origin, 'generated')
  const duplicate = engine([teach, generated, transfer, check, generated])
  assert.equal((await buildLesson({ ...source, workbook: [] }, duplicate.model)).status, 'held')
})

test('model responses never set chapter identity or commit actions', async () => {
  const { model } = engine([{ ...teach, lessonId: 'override', invoke: 'unsafe' }])
  await assert.rejects(buildLesson(source, model), /모델 출력/)
  const aborted = AbortSignal.abort()
  await assert.rejects(buildLesson(source, model, aborted), { name: 'AbortError' })
})

test('unverified numerical examples, empty rationales and embedded answer fragments are held', async () => {
  const bad = [
    [
      { ...teach, introduction: '1명이 10점, 2명이 20점, 3명이 30점이면 학생 수는 5명입니다.' },
      answer,
    ],
    [teach, { ...answer, A: question.options[0] }],
    [teach, { ...answer, solution: '공식입니다.\nkey":"C"}{' }],
  ]
  for (const [intro, solved] of bad) {
    const { model } = engine([intro, solved, check, generated, transfer, check])
    const result = await buildLesson(source, model)
    assert.equal(result.status, 'held')
  }
})

test('same days reworded do not count as transfer and choice lists are not printed twice', async () => {
  const duplicate = engine([
    teach,
    answer,
    check,
    {
      ...generated,
      prompt: '예약자 있는 책의 반납일이 일요일이고 다음 개관일은 월요일입니다. 반납일은?',
    },
    answer,
    check,
  ])
  assert.equal((await buildLesson(source, duplicate.model)).status, 'held')
  const { model } = engine([
    teach,
    answer,
    check,
    { ...generated, prompt: generated.prompt + '\nA. 금요일\nB. 토요일\nC. 일요일\nD. 월요일' },
    transfer,
    check,
  ])
  const result = await buildLesson(source, model)
  assert.equal(result.status, 'ready')
  if (result.status === 'ready')
    assert.equal(result.lesson.sections[0]?.followUp?.prompt, generated.prompt)
})

test('a single changed source line cannot be silently omitted from the index', async () => {
  const { model, calls } = engine([teach, answer, check, generated, transfer, check])
  const result = await buildLesson(
    { ...source, source: { ...source.source, spans: source.source.spans.slice(0, 1) } },
    model,
  )
  assert.equal(result.status, 'held')
  assert.equal(calls.length, 0)
})

test('broken arithmetic in a distractor explanation blocks grading even with matching keys', async () => {
  for (const [formula, expected] of [
    ['8 × 5 = 4속이므로 C는 틀렸다.', 'held'],
    ['10점 ÷ 4명 = 2.5점이다.', 'ready'],
    ['10점 × 4명 = 41점이다.', 'held'],
    ['0.1 + 0.2 = 0.3이다.', 'ready'],
    ['4 / 0 = 0이 된다.', 'held'],
    ['5 + 3 × 2 = 11이다.', 'ready'],
    ['2 × 3 = 4 + 2이다.', 'ready'],
    ['2 - 5 = -3이다.', 'ready'],
  ]) {
    const { model } = engine([teach, answer, check, generated, { ...transfer, D: formula }, check])
    const result = await buildLesson(source, model)
    assert.equal(result.status, expected, formula)
  }
})

test('a checked numerical result identifies wrong answers by their difference without inventing a cause', async () => {
  const numbers = {
    ...question,
    options: ['2.5점', '14점', '40점', '10점'],
    prompt: '4명의 평균이 10점입니다. 총점은?',
  }
  const { model } = engine([
    teach,
    { ...answer, solution: '10 × 4 = 40점입니다.', A: '평균을 사람 수로 나누면 평균이 됩니다.' },
    {
      ...check,
      A: ['1'],
      B: ['1'],
      C: ['1'],
      D: ['1'],
      reason: '평균과 인원수를 곱하면 40점이에요.',
    },
    {
      prompt: '학생 6명의 평균이 5점일 때 총점은?',
      result: '30점',
      A: '20점',
      B: '25점',
      C: '30점',
      D: '35점',
    },
    { ...answer, solution: '평균에 사람 수를 곱하면 5 × 6 = 30점입니다.' },
    {
      ...check,
      A: ['1'],
      B: ['1'],
      C: ['1'],
      D: ['1'],
      reason: '평균에 사람 수를 곱하면 30점이에요.',
    },
  ])
  const result = await buildLesson(
    {
      ...source,
      source: index(
        '총점은 평균에 사람 수를 곱해 구한다.\n반납일이 휴관일이면 다음 개관일에 반납한다.',
      ),
      workbook: [numbers],
    },
    model,
  )
  assert.equal(result.status, 'ready')
  if (result.status === 'ready') {
    const q = result.lesson.questions[0]!
    assert.match(q.options[2]!.reason, /“총점은 평균에 사람 수를 곱해 구한다.”/)
    assert.match(q.options[0]!.reason, /37\.5점/)
    assert.doesNotMatch(q.options[0]!.reason, /나누면 평균/)
  }
})

test('a correct key cannot turn an invented cause into a published option explanation', async () => {
  const loan =
    '다른 사람의 예약이 있는 책은 연장할 수 없다.\n반납일이 휴관일이면 다음 개관일에 반납한다.'
  const sheet = {
    ...question,
    prompt: '예약된 책이 일요일 만기입니다. 일요일 휴관, 월요일 개관이면?',
    options: ['연장 신청', '일요일 반납', '월요일 반납', '화요일 반납'],
  }
  const wrong = { ...answer, A: '휴관일이므로 연장은 불가능합니다.' }
  const { model } = engine([
    teach,
    wrong,
    { ...check, A: ['1'], B: ['2'], C: ['2'], D: ['2'] },
    generated,
    transfer,
    check,
  ])
  const result = await buildLesson({ ...source, source: index(loan), workbook: [sheet] }, model)
  assert.equal(result.status, 'ready')
  if (result.status === 'ready') {
    const rationale = result.lesson.questions[0]!.options[0]!.reason
    assert.match(rationale, /다른 사람의 예약이 있는 책은 연장할 수 없다/)
    assert.doesNotMatch(rationale, /휴관일이므로 연장/)
  }
})
test('verification holds missing, mixed, excessive and unknown references on any option', async () => {
  for (const A of [[], ['999'], ['HOLD'], ['1', 'HOLD'], ['1', '2', '1', '2', '1'], [2], '2']) {
    const { model } = engine([teach, answer, { ...check, A }, generated, transfer, check])
    assert.equal((await buildLesson(source, model)).status, 'held')
  }
})

test('four rules survive verification and storage, but an unsupported fourth or fifth cannot pass', async (t) => {
  const rules = [
    '대출 기간은 일주일이다.',
    '반납일이 휴관일이면 다음 개관일에 반납한다.',
    '일요일에는 문을 닫는다.',
    '월요일은 정상 운영한다.',
  ]
  const input = { ...source, source: index([...rules, '학생증을 지참한다.'].join('\n')) }
  const solution =
    '일주일 뒤인 일요일에는 문을 닫아 휴관일이므로 정상 운영하는 다음 개관일인 월요일에 반납합니다.'
  const run = (C: string[]) =>
    buildLesson(
      input,
      engine([teach, { ...answer, solution }, { ...check, C }, generated, transfer, check]).model,
    )
  const refs = ['1', '2', '3', '4']
  for (const invalid of [[...refs, '5'], ['1', '2', '3', '99'], ['1', '2', '3', '5'], []])
    assert.equal((await run(invalid)).status, 'held')
  const result = await run(refs)
  if (result.status !== 'ready') assert.fail()
  const { lesson } = result
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(lesson)
  const saved = store.solutions(lesson.id)[0]!
  assert.deepEqual(saved.verification!.citations[2], rules)
  for (const rule of rules) assert.ok(saved.options[2]!.reason.includes(rule))
  for (const invalid of [
    [...rules, '학생증을 지참한다.'],
    [...rules.slice(0, 3), '위조'],
  ]) {
    lesson.questions[0]!.verification!.citations[2] = invalid
    assert.equal(matchesEvidence(lesson), false)
  }
})

test('direct editions retain their ID across AI policy changes', () => {
  const result = buildDirect(source)
  if (result.status !== 'ready') assert.fail()
  assert.equal(result.lesson.id, 'f01613b1668fb3bf15d62ef5ed9c0a0bf87b0907c4e54f1a21b75c5b2a95fc5d')
})

test('completed older editions still install and return single citations unchanged', async (t) => {
  const { model } = engine([teach, answer, check, generated, transfer, check])
  const result = await buildLesson(source, model)
  if (result.status !== 'ready') assert.fail()
  const { lesson } = result
  lesson.evidence!.policy = 'ko-KR/4'
  const old = Array<string>(4).fill('반납일이 휴관일이면 다음 개관일에 반납한다.')
  for (const q of [...lesson.questions, lesson.sections[0]!.followUp])
    q!.verification!.citations = old
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(lesson)
  assert.deepEqual(store.solutions(lesson.id)[0]!.verification!.citations, old)
})

test('equal values with the same unit or a false calculation after punctuation cannot be graded', async () => {
  for (const [A, B] of [
    ['40', '40.0'],
    ['40.00점', '40점'],
    ['-0', '0'],
    ['04원', '4 원'],
  ]) {
    const { model } = engine([teach, answer, check, { ...generated, A, B }, answer, check])
    assert.equal((await buildLesson(source, model)).status, 'held')
  }
  for (const sentence of ['계산합니다. 8 × 5 = 41점입니다.', '따라서, 8 × 5 = 41입니다.']) {
    const { model } = engine([
      teach,
      { ...answer, solution: sentence },
      check,
      generated,
      transfer,
      check,
    ])
    assert.equal((await buildLesson(source, model)).status, 'held')
  }
})
test('installation refuses forged citations, omitted spans and substituted workbook options', async (t) => {
  const { model } = engine([teach, answer, check, generated, transfer, check])
  const result = await buildLesson(source, model)
  assert.equal(result.status, 'ready')
  if (result.status !== 'ready') return
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { lesson } = result
  for (const edit of [
    (l: typeof lesson) => {
      l.sections[0]!.source.location = '규정.md · 99쪽'
    },
    (l: typeof lesson) => {
      l.sections[0]!.source.quote = '예약 도서도 연장 가능합니다.'
    },
    (l: typeof lesson) => {
      l.evidence!.source.spans.pop()
      l.evidence!.links.pop()
    },
    (l: typeof lesson) => {
      l.questions[0]!.options[1]!.text = '변조'
    },
  ]) {
    const copy = structuredClone(lesson)
    edit(copy)
    assert.throws(() => store.install(copy), /원문/)
  }
})
test('solutions keep the source of the key and independent checks outside the exam payload', async (t) => {
  for (const provided of [false, true]) {
    const { model } = engine([teach, answer, check, generated, transfer, check])
    const { number, prompt, options } = question
    const result = await buildLesson(
      { ...source, workbook: [provided ? question : { number, prompt, options }] },
      model,
    )
    assert.equal(result.status, 'ready')
    if (result.status !== 'ready') return
    const store = new StudyStore(':memory:')
    t.after(() => store.close())
    store.install(result.lesson)
    const q = store.solutions(result.lesson.id)[0]!
    assert.equal(q.verification?.keySource, provided ? 'provided' : 'inferred')
    assert.equal(q.verification?.reason, check.reason)
    assert.doesNotMatch(
      JSON.stringify(store.start(result.lesson.id)),
      /verification|가장 가까운 개관일|keySource/,
    )
  }
})

test('a second condition unique to a distractor stays visible beside the cited main rule', async () => {
  const sample =
    '다른 사람의 예약이 있는 책은 연장할 수 없다.\n반납일이 휴관일이면 다음 개관일에 반납한다.'
  const alternative = {
    ...generated,
    A: '대출 기간을 연장한다',
    C: '일요일에 반납한다',
    D: '일요일에 반납하고 예약자에게 통보한다',
  }
  const { model } = engine([
    teach,
    answer,
    check,
    alternative,
    transfer,
    { ...check, A: ['2', '1'] },
  ])
  const result = await buildLesson({ ...source, source: index(sample) }, model)
  assert.equal(result.status, 'ready')
  if (result.status === 'ready') {
    const items = result.lesson.sections[0]!.followUp!.options
    assert.match(items[0]!.reason, /예약이 있는 책은 연장할 수 없다/)
    assert.match(items[3]!.reason, /통보/)
    assert.doesNotMatch(items[3]!.reason, /통보가 필요 없다|통보할 필요가 없다/)
  }
})

test('a compound conclusion retains both rules without attributing one action to the other', async () => {
  const original = {
    ...question,
    options: ['할인 신청', '일요일 관람', '할인 없이 월요일에 관람', '화요일 관람'],
    prompt: '쿠폰이 만료됐고 일요일이 휴관이면 월요일 개관 시 관람 방법은?',
  }
  const restriction = '만료된 쿠폰으로는 할인할 수 없다.'
  const calendar = '휴관일이면 다음 개관일에 관람한다.'
  const { model } = engine([
    teach,
    {
      ...answer,
      solution: '쿠폰이 만료돼 할인은 받을 수 없어요. 휴관일 다음인 월요일에 관람해요.',
      C: '휴관 때문에 할인할 수 없습니다.',
    },
    {
      ...check,
      A: ['1'],
      C: ['1', '2'],
      reason: '만료된 쿠폰은 할인이 안 돼요. 다음 개관일인 월요일에 관람해요.',
    },
    generated,
    transfer,
    check,
  ])
  const result = await buildLesson(
    { ...source, source: index(restriction + '\n' + calendar), workbook: [original] },
    model,
  )
  assert.equal(result.status, 'ready')
  if (result.status !== 'ready') return
  const options = result.lesson.questions[0]!.options
  assert.ok(options[2]!.reason.includes(restriction))
  assert.ok(options[2]!.reason.includes(calendar))
  assert.doesNotMatch(options[2]!.reason, /휴관 때문에/)
  assert.ok(!options[1]!.reason.includes(restriction))
})

test('five-option sources require a reason and independent evidence for E while generated practice keeps four', async () => {
  const original = {
    ...question,
    key: 'E' as const,
    options: ['토요일', '일요일', '수요일', '화요일', '월요일'],
  }
  const solved = { ...answer, key: 'E', C: '너무 늦습니다.', E: answer.C }
  const verified = { ...check, key: 'E', candidates: ['E'], E: ['2'] }
  const input = { ...source, workbook: [original] }
  const { model, calls } = engine([teach, solved, verified, generated, transfer, check])
  const result = await buildLesson(input, model)
  assert.equal(result.status, 'ready')
  assert.ok(matchesEvidence(result.lesson))
  const q = result.lesson.questions[0]!
  assert.equal(q.correctId, q.options[4]?.id)
  assert.equal(q.verification?.citations.length, 5)
  assert.deepEqual((calls[2]!.schema.properties as Record<string, unknown>).candidates, {
    type: 'array',
    items: { type: 'string', enum: ['A', 'B', 'C', 'D', 'E'] },
    minItems: 0,
    maxItems: 5,
  })
  for (const request of calls.slice(1, 3)) {
    assert.deepEqual(request.data.options, {
      A: '토요일',
      B: '일요일',
      C: '수요일',
      D: '화요일',
      E: '월요일',
    })
    assert.match(request.system, /A,B,C,D,E/)
    assert.ok((request.schema.required as string[]).includes('E'))
    assert.deepEqual((request.schema.properties as { key: { enum: string[] } }).key.enum, [
      'A',
      'B',
      'C',
      'D',
      'E',
      'HOLD',
    ])
  }
  for (const request of calls.slice(3))
    assert.ok(!(request.schema.required as string[]).includes('E'))
  for (const response of [
    { ...verified, candidates: ['E', 'C'] },
    { ...verified, E: ['HOLD'] },
    { ...verified, reason: 'E는 오답입니다.' },
  ]) {
    const held = await buildLesson(input, engine([teach, solved, response]).model)
    assert.equal(held.status, 'held')
  }
})

test('a transfer cannot repeat a nonnumeric question by changing punctuation or spacing', async () => {
  const other = {
    ...question,
    prompt: '휴관일 만기인 책을 언제까지 반납하나요?',
  }
  for (const prompt of [
    '휴관일 만기인 책을 언제까지 반납하나요 ？',
    '휴관일  만기인 책을 언제까지 반납하나요.',
    '휴관일 만기인 책을, 언제까지 반납하나요?',
    '“휴관일 만기인 책을 언제까지 반납하나요?”',
    '휴관일 만기인 책을 언제까지 반납하\u200d나요?',
    '휴관일 만기인 책을 언제까지 반납\u200b하나요?',
  ]) {
    const { model, calls } = engine([
      teach,
      answer,
      check,
      { ...generated, prompt },
      transfer,
      check,
    ])
    const result = await buildLesson({ ...source, workbook: [other] }, model)
    if (result.status !== 'held') assert.fail('duplicate practice was accepted')
    assert.equal(result.issues[0]?.code, 'duplicate')
    assert.equal(calls.length, 4)
  }
})

test('prompt identity ignores style while preserving math operators and decimal places', () => {
  assert.equal(promptIdentity('“HTTP 요청은?”'), promptIdentity('http 요청은 ?'))
  for (const [a, b] of [
    ['a + b', 'a - b'],
    ['4.2', '42'],
    ['(a+b)/c', 'a+b/c'],
    ['x/y', 'xy'],
  ] as const)
    assert.notEqual(promptIdentity(a), promptIdentity(b))
})

test('a numeric practice has a single proposed result, hidden from both solvers and checked against the options', async () => {
  const input = {
    ...source,
    source: index('총길이는 한 장의 길이에 장수를 곱해 구한다.'),
    workbook: [
      {
        number: 2,
        prompt: '길이 4cm의 종이 세 장을 이어 붙이면 총길이는?',
        options: ['8cm', '10cm', '12cm', '20cm'],
        key: 'C' as const,
      },
    ],
  }
  const solution = '총길이는 한 장의 길이에 장수를 곱해 4 × 3 = 12cm입니다.'
  const practice = '총길이는 한 장의 길이에 장수를 곱해 5 × 6 = 30cm입니다.'
  const verify = { ...check, A: ['1'], B: ['1'], C: ['1'], D: ['1'] }
  for (const result of ['30cm', '30.00 cm', '29cm', '31cm']) {
    const { model, calls } = engine([
      teach,
      { ...answer, solution },
      { ...verify, reason: solution },
      {
        prompt: '5cm짜리 종이 여섯 장을 이어 붙이면 총길이는?',
        result,
        A: '29cm',
        B: '26cm',
        C: '30cm',
        D: '33cm',
      },
      { ...answer, solution: practice },
      { ...verify, reason: practice },
    ])
    const built = await buildLesson(input, model)
    assert.ok((calls[3]!.schema.required as string[]).includes('result'))
    if (result.startsWith('30')) {
      assert.equal(built.status, 'ready')
      for (const call of calls.slice(4)) {
        assert(!('result' in call.data))
        assert(!('key' in call.data))
      }
    } else {
      if (built.status !== 'held') assert.fail('unverified result published')
      assert.equal(built.issues[0]?.code, 'generated_conflict')
      assert.equal(calls.length, result === '31cm' ? 4 : 6)
    }
  }
})
