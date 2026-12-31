import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adapt, type Context } from '../core/adaptive.ts'
import { cases } from '../evals/cases.ts'
import type { ModelRequest, StudyModel } from '../core/model.ts'

export function context(subject: number, selection: number): Context {
  const input = cases[subject]!.input
  const original = input.workbook[0]!
  const unknown = selection < 0
  return {
    title: input.chapter,
    source: input.source.text,
    before:
      subject === 0
        ? '점수의 총합을 사람 수로 나누면 평균을 구할 수 있습니다.'
        : '예약 여부에 따라 연장 가능 여부가 달라집니다.',
    review: {
      conceptId: 'c',
      action: 'revise',
      signals: unknown
        ? [{ questionId: 'q', kind: 'unknown' }]
        : [{ questionId: 'q', kind: 'incorrect', optionId: String(selection) }],
    },
    questions: [
      {
        id: 'q',
        origin: 'workbook',
        number: 1,
        prompt: original.prompt,
        conceptId: 'c',
        correctId: subject === 0 ? '2' : '1',
        options: original.options.map((text, i) => ({
          id: String(i),
          text,
          reason: '근거를 대조합니다.',
        })),
        solution: subject === 0 ? '총점 = 10 × 4 = 40점입니다.' : '연장 없이 월요일에 반납합니다.',
      },
    ],
  }
}
const step =
  '반납 날짜의 조정과 대출 기간 연장을 따로 살펴보세요. 달력에서 반납일을 짚고, 문이 닫혀 있으면 다음에 문을 여는 날까지 손가락을 옮겨 보세요.'
function scripted(content = step, decision = 'yes') {
  const calls: ModelRequest[] = []
  const model: StudyModel = {
    name: 'script',
    async generate(req) {
      calls.push(req)
      return req.stage === 'revise'
        ? {
            paragraph: content,
            anchor: '다른 사람의 예약이 있는 책은 연장할 수 없다.',
          }
        : { supported: decision, useful: 'yes' }
    },
  }
  return { model, calls }
}
test('different distractors yield different worked contrasts without carrying exam values or learner history into the book', async () => {
  const { model, calls } = scripted()
  const additions = new Set<string>()
  for (const [index, pattern] of [
    [0, /나누/],
    [1, /더하|더한|더할|더해/],
    [3, /한 사람/],
    [-1, /먼저/],
  ] as const) {
    const c = context(0, index)
    const patch = await adapt(c, model)
    assert.equal(patch.kind, 'ready')
    if (patch.kind !== 'ready') continue
    assert.match(patch.paragraph, pattern)
    assert.doesNotMatch(patch.paragraph, /2\.5|14점|40점|10점|오답|점수를 골|선택|학습자|시험|회차/)
    assert.match(patch.paragraph, /×/)
    assert.ok(c.source.includes(patch.anchor))
    additions.add(patch.paragraph)
  }
  assert.equal(additions.size, 4)
  assert.equal(calls.length, 0)
})
test('writing uses the actual selection, but audit receives no private response or generated answer key', async () => {
  const { model, calls } = scripted()
  const c = context(1, 2)
  const patch = await adapt(c, model)
  assert.equal(patch.kind, 'ready')
  assert.match(JSON.stringify(calls[0]!.data), /7일 연장 신청/)
  assert.doesNotMatch(JSON.stringify(calls[1]!.data), /7일 연장 신청|월요일|questionId|correctId/)
  assert.equal((await adapt({ ...c, before: step }, model)).kind, 'held')
  assert.equal((await adapt(c, scripted(step, 'no').model)).kind, 'held')
})
test('no unsupported facts, copied choices, embedded instructions, repetitions or learner claims in generated prose', async () => {
  const c = context(1, 2)
  for (const bad of [
    c.before,
    '당신은 오답을 골랐어요. ' + step,
    '정답은 B입니다. ' + step,
    '연장 없이 월요일에 반납하면 됩니다. ' + step,
    '15일 뒤에 반납합니다. ' + step,
    '이번 회차에서 선택했던 이유는 무엇인가요?',
    step + ' ' + step,
    '문제가 어려웠나요?',
    '반납일이 휴관일이면 예약 여부에 관계없이 다음 개관일에 반납한다.',
  ]) {
    assert.equal((await adapt(c, scripted(bad).model)).kind, 'held', bad)
  }
})
test('guessed correct answers do not trigger a paragraph', async () => {
  const c = context(0, 0)
  const { calls, model } = scripted()
  c.review = {
    conceptId: 'c',
    action: 'recheck',
    signals: [{ kind: 'guessedCorrect', questionId: 'q' }],
  }
  assert.equal((await adapt(c, model)).kind, 'held')
  assert.equal(calls.length, 0)
})

test('an explicit independence rule is taught by varying just the factor that cannot change the outcome', async () => {
  const { model, calls } = scripted()
  const draft = await adapt(context(1, -1), model)
  if (draft.kind !== 'ready') assert.fail(draft.reason)
  assert.match(draft.paragraph, /예약/)
  assert.match(draft.paragraph, /두 칸/)
  assert.match(draft.paragraph, /다음 개관일/)
  assert.doesNotMatch(draft.paragraph, /일요일|월요일|정답/)
  const c = context(1, -1)
  c.questions[0]!.prompt = '가입한 사람이 공휴일에 신청할 수 있는 날은?'
  c.source = '이용일이 공휴일이면 가입 여부에 관계없이 다음 영업일에 신청한다.'
  const other = await adapt(c, model)
  if (other.kind !== 'ready') assert.fail(other.reason)
  assert.match(other.paragraph, /가입/)
  assert.match(other.paragraph, /다음 영업일/)
  assert.equal(calls.length, 0)
})

test('avoid revealing a reserved problem and keep a new contrast after a different error', async () => {
  const c = context(0, 0)
  const { model } = scripted()
  const draft = await adapt(
    { ...c, reserved: '세 명의 평균 점수가 6점입니다. 총점은? 18점' },
    model,
  )
  if (draft.kind !== 'ready') assert.fail()
  assert.doesNotMatch(draft.paragraph, /18점|6 × 3/)
  const first = await adapt(c, model)
  if (first.kind !== 'ready') assert.fail()
  const next = await adapt({ ...context(0, 1), before: c.before + ' ' + first.paragraph }, model)
  if (next.kind !== 'ready') assert.fail()
  assert.match(next.paragraph, /섞게/)
  assert.doesNotMatch(next.paragraph, /6 × 3/)
})
test('a missed application revisits a repeated calculation with a separate inverse check', async () => {
  const c = context(0, 1)
  const { model, calls } = scripted()
  const first = await adapt(c, model)
  if (first.kind !== 'ready') assert.fail()
  const before = c.before + '\n\n' + first.paragraph
  const patch = await adapt({ ...c, before, transfer: true }, model)
  if (patch.kind !== 'ready') assert.fail(patch.reason)
  assert.match(patch.paragraph, /÷/)
  assert.doesNotMatch(patch.paragraph, /6 × 3|14점|40점|10점|섞게/)
  assert.equal(calls.length, 0)
  assert.equal(
    (await adapt({ ...c, before: before + '\n\n' + patch.paragraph, transfer: true }, model)).kind,
    'held',
  )
})

test('a verified transfer can use a different unit but must still agree with the product', async () => {
  const c = context(0, 1)
  const { model, calls } = scripted()
  const first = await adapt(c, model)
  if (first.kind !== 'ready') assert.fail()
  c.before += '\n\n' + first.paragraph
  c.transfer = true
  const q = c.questions[0]!
  q.prompt = '봉사자 네 명의 하루 평균 접수 건수가 9건이라면 접수 건수의 총합은?'
  q.origin = 'generated'
  q.verification = {
    keySource: 'generated',
    reason: '검산',
    citations: Array(4).fill(first.anchor),
  }
  q.options.forEach((option, i) => {
    option.text = ['27건', '13건', '36건', '9건'][i]!
  })
  const next = await adapt(c, model)
  if (next.kind !== 'ready') assert.fail(next.reason)
  assert.match(next.paragraph, /거꾸로/)
  assert.doesNotMatch(next.paragraph, /36건|13건|접수/)
  assert.equal(calls.length, 0)
  q.options[2]!.text = '37건'
  assert.equal((await adapt(c, model)).kind, 'held')
  assert.equal(calls.length, 1)
})
test('a shared word is insufficient for an unrelated rule, and answer citations govern editing', async () => {
  const c = context(1, -1)
  c.questions[0]!.prompt = '예약자가 있는 책의 연장 신청은 가능한가요?'
  const scriptedEditor = scripted()
  await adapt(c, scriptedEditor.model)
  assert.equal(scriptedEditor.calls[0]?.stage, 'revise')
  const other = context(1, 2)
  other.questions[0]!.verification = {
    keySource: 'provided',
    reason: '연장',
    citations: Array(4).fill('대출 기간은 기본 7일이다.'),
  }
  assert.equal((await adapt(other, scripted().model)).kind, 'held')
})

test('editing accepts either stored citation shape and uses only the selected option', async () => {
  const ban = '다른 사람의 예약이 있는 책은 연장할 수 없다.'
  const other = '대출 기간은 기본 7일이다.'
  for (const cited of [ban, [other, ban]]) {
    const c = context(1, 2)
    c.questions[0]!.verification = {
      keySource: 'provided',
      reason: '연장',
      citations: [other, other, cited, other],
    }
    const { model, calls } = scripted()
    assert.equal((await adapt(c, model)).kind, 'ready')
    const properties = calls[0]!.schema.properties as Record<string, { enum: string[] }>
    assert.deepEqual(properties.anchor!.enum, [ban])
  }
})

test('a single differing role narrows revision to its source words without disclosing the key', async () => {
  const target = '기준표에서 등급에 맞는 칸을 찾는다.'
  const common = '공통항목은 이름을 기록한다.'
  for (const separator of [' – ', ' — ', ' → ']) {
    const c = context(1, 2)
    c.source = common + ' ' + target
    const q = c.questions[0]!
    q.prompt = '비공개 질문 본문'
    const roles = ['공통항목', '참조값', '비공개답안 공통항목 기준표']
    q.options[1]!.text = roles.join(separator)
    q.options[2]!.text = [...roles.slice(0, 2), '가 공통항목 기준표'].join(separator)
    const { model, calls } = scripted()
    await adapt(c, model)
    const req = calls[0]!
    assert.equal(req.data.focus, '기준표')
    assert.deepEqual(Object.keys(req.data).sort(), ['alternatives', 'current', 'focus', 'source'])
    assert.doesNotMatch(JSON.stringify(req), /비공개답안|비공개 질문 본문/)
    const properties = req.schema.properties as Record<string, { enum: string[] }>
    assert.deepEqual(properties.anchor!.enum, [target])
    q.verification = {
      keySource: 'provided',
      reason: '판정',
      citations: [target, target, common, target],
    }
    const blocked = scripted()
    assert.equal((await adapt(c, blocked.model)).kind, 'held')
    assert.equal(blocked.calls.length, 0)
  }
})

test('ordinary choices and ambiguous role differences keep the existing focus rule', async () => {
  for (const [selected, correct] of [
    ['긴공통항목–기준표', '긴공통항목–등급표'],
    ['긴공통항목 – 기준표 – 이름', '긴공통항목 – 등급표 – 날짜'],
    ['긴공통항목 → 기준표', '긴공통항목 – 등급표'],
  ] as const) {
    const c = context(1, 2)
    c.source = '긴공통항목은 표의 이름이다. 기준표에서 등급을 찾는다.'
    const q = c.questions[0]!
    q.options[1]!.text = correct
    q.options[2]!.text = selected
    const { model, calls } = scripted()
    await adapt(c, model)
    assert.equal(calls[0]?.data.focus, '긴공통항목')
  }
})

test('a positive audit cannot approve a paragraph reversing the anchor permission', async () => {
  const c = context(1, 2)
  const lead = '먼저 다른 사람의 예약이 있는 책인지 확인합니다. '
  for (const ending of [
    '예약이 있어도 대출 기간을 자유롭게 연장할 수 있습니다.',
    '예약이 있어도 연장할 수 있습니다.',
    '다른 사람의 예약이 있는 책도 연장이 가능합니다.',
  ]) {
    const editor = scripted(lead + ending)
    assert.equal((await adapt(c, editor.model)).kind, 'held')
    assert.equal(editor.calls.length, 1)
  }
  for (const ending of [
    '예약이 없으면 대출 기간을 연장할 수 있습니다.',
    '예약이 있어도 특별 허가가 있으면 연장할 수 있습니다.',
    '예약이 있어도 다른 책을 연장할 수 있습니다.',
    '예약이 있어도 승인된 경우에만 대출 기간을 연장할 수 있습니다.',
    '예약이 있어도 연장할 수 있다고 생각하기 쉽지만 그렇지 않습니다.',
  ]) {
    assert.equal((await adapt(c, scripted(lead + ending).model)).kind, 'ready', ending)
  }
})

test('a ranking error asks for a comparison procedure without sending the question or answer key', async () => {
  for (const [ask, expected] of [
    ['가장 많이', '가장 큰'],
    ['가장 적게', '가장 작은'],
  ] as const) {
    const c = context(1, 2)
    const row = '하늘 4개, 여름 2개, 봄빛 8개, 새벽 6개를 모았다.'
    const other = '새벽 팀도 블록을 가져왔다.'
    c.source = row + '\n' + other
    const q = c.questions[0]!
    q.prompt = '비공개 모임에서 블록을 ' + ask + ' 모은 팀은?'
    q.options = ['하늘', '여름', '새벽', '봄빛'].map((text, i) => ({
      id: String(i),
      text,
      reason: '근거',
    }))
    q.correctId = ask === '가장 많이' ? '3' : '1'
    q.verification = {
      keySource: 'provided',
      citations: [[row], [row], [row, other], [row]],
      reason: '비교',
    }
    const { model, calls } = scripted()
    const paragraph =
      '팀마다 모은 개수를 같은 기준으로 비교합니다. 모든 팀을 빠짐없이 살펴보고 ' +
      expected +
      ' 값을 가진 팀을 찾아보세요.'
    const patch = await adapt(c, {
      ...model,
      async generate(req, signal) {
        if (req.stage === 'revise') {
          calls.push(req)
          return { anchor: row, paragraph }
        }
        return model.generate(req, signal)
      },
    })
    assert.match(String(calls[0]?.data.focus), new RegExp(expected))
    assert.match(String(calls[1]?.system), new RegExp(expected))
    assert.doesNotMatch(JSON.stringify(calls[1]?.data), /비공개 모임|alternatives|correctId/)
    assert.doesNotMatch(JSON.stringify(calls[0]), /비공개 모임|correctId/)
    assert.equal(patch.kind, 'ready')
    const reversed = paragraph.replace(expected, expected === '가장 큰' ? '가장 작은' : '가장 큰')
    for (const invalid of [
      { anchor: row, paragraph: reversed },
      { anchor: other, paragraph },
    ]) {
      const rejected = await adapt(c, {
        ...model,
        async generate(req) {
          assert.equal(req.stage, 'revise', 'stop before spending a second request')
          return invalid
        },
      })
      assert.equal(rejected.kind, 'held')
    }
  }
})

test('the author learns which positional argument differs, never the keyed function call', async () => {
  const c = context(1, 2)
  c.source = '가로 이동량은 시작점과 끝점의 차이다.'
  const q = c.questions[0]!
  q.prompt = '비공개 좌표 문제'
  q.options[1]!.text = 'move(13, 7)'
  q.options[2]!.text = 'move(10, 7)'
  const { calls, model } = scripted()
  await adapt(c, model)
  assert.match(String(calls[0]?.data.focus), /첫 번째 인수/)
  assert.doesNotMatch(JSON.stringify(calls[0]), /비공개 좌표|move\(13/)
})
