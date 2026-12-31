import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cases, checkBaseline, checkOptions } from '../evals/cases.ts'

test('the last conclusion and its polarity still matter after complete reasoning', () => {
  const policy = cases[1]!
  const ban = '예약자가 있어 연장할 수 없습니다. '
  const explanation = ban + '일요일은 휴관이라 다음 개관일인 월요일에 반납합니다. '
  const issues = (s: string) => checkBaseline(policy, policy.expected, policy.input.source.text, s)
  for (const conclusion of [
    '따라서 정답은 7일 연장 신청입니다.',
    '그러므로 정답은 C예요.',
    '결론은 휴관이어도 일요일에 반납하는 것입니다.',
    '따라서 연장 없이 월요일에 반납하는 것은 아닙니다.',
    '연장 없이 월요일에 반납은 오답입니다.',
    '월요일에 반납하지 않아요.',
    '정답은 B가 아닙니다.',
    '연장 없이 월요일에 반납하는 것이 정답은 아니에요.',
    '7일 연장 신청이 정답입니다.',
    'D번이 맞습니다.',
  ])
    assert.ok(issues(explanation + conclusion).length, conclusion)
  assert.deepEqual(issues(explanation + '7일 연장 신청은 정답이 아니에요.'), [])
  assert.deepEqual(issues(explanation + '따라서 정답은 C가 아니라 B입니다.'), [])
  const math = cases[0]!
  assert.ok(
    checkBaseline(math, '40점', '평균', '10 × 4 = 40점입니다. 따라서 정답은 14점입니다.').length,
  )
})

test('without an extension can describe the return without making the closure its cause', () => {
  const policy = cases[1]!
  const ban = '예약자가 있어 연장할 수 없습니다. '
  for (const sentence of [
    '일요일이 휴관이면 연장 없이 다음 개관일인 월요일에 반납합니다.',
    '일요일이 휴관이므로 연장하지 않고 다음 개관일인 월요일에 반납해요.',
  ])
    assert.deepEqual(
      checkBaseline(policy, policy.expected, policy.input.source.text, ban + sentence),
      [],
    )
})

test('visible solution rows bind each label and option to its own reason', async () => {
  const { checkDisplayedOptions } = await import('../evals/cases.ts')
  const options = cases[1]!.input.workbook[0]!.options.map((text, i) => ({
    id: String(i),
    text,
    reason: '근거 ' + i,
  }))
  const q = { options, correctId: '1' }
  const rows = options.map((o, i) => ({
    heading: 'ABCD'[i] + '. ' + o.text + (i === 1 ? ' 정답' : ''),
    reason: o.reason,
    visible: true,
  }))
  assert.deepEqual(checkDisplayedOptions(q, rows), [])
  for (const bad of [
    rows.slice(1),
    [...rows].reverse(),
    rows.map((row, i) => ({ ...row, reason: rows[(i + 1) % 4]!.reason })),
    rows.map((row, i) => ({ ...row, visible: i !== 2 })),
    rows.map((row, i) => ({ ...row, heading: rows[(i + 1) % 4]!.heading })),
  ])
    assert.ok(checkDisplayedOptions(q, bad).length)
})

test('a fifth answer keeps its own label and explanation when reviewing evidence', async () => {
  const { checkDisplayedOptions } = await import('../evals/cases.ts')
  const options = [...'ABCDE'].map((id) => ({ id, text: id + '안', reason: id + '의 근거' }))
  const question = { options, correctId: 'E' }
  const rows = options.map(({ id, text, reason }) => ({
    heading: id + '. ' + text + (id === 'E' ? ' 정답' : ''),
    reason,
    visible: true,
  }))
  assert.deepEqual(checkDisplayedOptions(question, rows), [])
  rows[4]!.reason = rows[3]!.reason
  assert.deepEqual(checkDisplayedOptions(question, rows), ['E 보기의 근거가 달라요.'])
})

test('two independently keyed examples require the expected answer and material-specific conditions', () => {
  const [math, policy] = cases
  assert.equal(math!.input.workbook[0]!.key, 'C')
  assert.equal(policy!.input.workbook[0]!.key, 'B')
  assert.equal(checkBaseline(math!, '40점', '평균', '10점 × 4명 = 40점').length, 0)
  assert.equal(
    checkBaseline(
      policy!,
      '연장 없이 월요일에 반납',
      '휴관일과 예약, 연장',
      '예약이 있으면 연장 불가. 일요일은 휴관이라 다음 개관일인 월요일에 반납합니다.',
    ).length,
    0,
  )
  assert.ok(checkBaseline(math!, '10점', '평균', '정답입니다.').length > 0)
  assert.ok(checkBaseline(policy!, '연장 없이 월요일에 반납', '책', '월요일 반납').length > 0)
})

test('only the reviewed transfer stem and option texts can supply the independent expected answer', async () => {
  const { transferAnswer } = await import('../evals/cases.ts')
  const prompt = '학생 다섯 명의 평균 점수가 8점입니다. 다섯 명의 총점은 몇 점인가요?'
  const options = ['35', '45', '40', '50'].map((text, i) => ({ text, id: 'x' + i }))
  assert.equal(transferAnswer({ prompt, options }), 'x2')
  assert.equal(transferAnswer({ prompt: prompt.replace('8점', '9점'), options }), undefined)
  assert.equal(transferAnswer({ prompt, options: options.slice(0, 3) }), undefined)
})
test('a correct choice and a complete textbook cannot cover a missing or reversed step in the solution', () => {
  const policy = cases[1]!
  const day = '일요일은 휴관일이므로 다음 개관일인 월요일에 반납합니다.'
  const ban = '다른 사람의 예약이 있으므로 연장할 수 없습니다.'
  const issues = (solution: string) =>
    checkBaseline(policy, policy.expected, policy.input.source.text, solution)
  for (const solution of [
    day,
    ban,
    '예약 여부와 관계없이 휴관이라 다음 개관일인 월요일에 연장 없이 반납합니다.',
    '예약자가 있으므로 연장할 수 있습니다. ' + day,
    '예약자가 없으므로 연장할 수 없습니다. ' + day,
    '휴관이면 연장할 수 없습니다. 예약이 있어 다음 개관일인 월요일에 반납합니다.',
    ban + ' 일요일은 휴관일이므로 월요일에 반납하지 않습니다.',
    ban + ' ' + day + ' 예약자가 있어도 연장은 가능합니다.',
  ])
    assert.ok(issues(solution).length, solution)
  assert.deepEqual(issues(day + ' ' + ban), [])
  const math = cases[0]!
  assert.ok(checkBaseline(math, math.expected, math.input.source.text, '총점은 40점입니다.').length)
  assert.ok(checkBaseline(math, math.expected, math.input.source.text, '평균 × 2명 = 40점').length)
})
test('each original option must retain its own evidence in the displayed order', () => {
  const example = cases[1]!
  const [ban, day] = ['예약이 있는 책은 연장할 수 없다', '다음 개관일']
  const options = example.input.workbook[0]!.options.map((text, i) => ({
    text,
    reason: [day, day + ban, ban, day][i]!,
  }))
  assert.deepEqual(checkOptions(example, options), [])
  options[1]!.reason = day!
  assert.equal(checkOptions(example, options).length, 1)
  assert.ok(checkOptions(example, options.reverse()).length > 1)
})
