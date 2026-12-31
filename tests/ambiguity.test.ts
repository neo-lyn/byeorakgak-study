import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDirect } from '../core/direct.ts'
import { buildChapter } from '../core/chapter.ts'
import { directIssueMessage } from '../core/direct-issues.ts'
import { splitNotes } from '../core/notes.ts'
import { sample } from './import-fixture.ts'
import { multi, chapterModel } from './multi-fixture.ts'

const options = ['4', '5', '6', '7']
function direct(prompt: string, choices = options, key: 'A' | 'B' | 'C' | 'D' = 'A') {
  return buildDirect({ ...sample, workbook: [{ number: 9, prompt, options: choices, key }] })
}
test('a single supplied key cannot settle an explicit multiple-answer instruction', () => {
  for (const prompt of [
    '옳은 것을 모두 고르시오.',
    '옳지 않은 보기를 두 개 고르세요.',
    '맞는 설명을 2개 선택하세요.',
    '해당하는 것을 모두 골라 보세요.',
    '복수 선택 가능',
    '맞는 것은? (복수 응답이 가능합니다.)',
    '다음 중 맞는 설명을 모두 고르시오.',
    'Which are true? Select all that apply.',
    'Choose two answers.',
  ]) {
    const result = direct(prompt)
    assert.equal(result.status, 'held', prompt)
    assert.equal(result.issues[0]?.code, 'ambiguous')
    assert.match(directIssueMessage(result.issues), /9번.*하나/)
  }
  for (const prompt of [
    '옳은 것을 모두 고른 것은?',
    '두 항목을 모두 선택한 조합은?',
    '두 개를 고르면 경우의 수는?',
    '복수 선택이 불가능할 때 고를 것은?',
    '설문에서 복수 응답을 허용하지 않을 때 올바른 설명은?',
    '복수 선택 가능한 경우의 수는?',
    '복수 선택 가능 여부를 묻는 항목은?',
    '모두 더하면 얼마인가요?',
    'Choose two books from a shelf. How many pairs are possible?',
  ])
    assert.equal(direct(prompt).status, 'ready', prompt)
})
test('unqualified numerical alternatives and exact comparisons can have multiple or zero solutions', () => {
  const values = ['1/2', '0.5', '0.25', '1']
  assert.equal(direct('이 비율과 같은 값은?', values).status, 'held')
  assert.equal(direct('이 비율과 같은 값은?', ['0.25', '해당 없음', '0.5', '1/2']).status, 'held')
  assert.equal(direct('다음 중 소수로 나타낸 값은?', ['0.5', '0.50', '0.25', '1']).status, 'held')
  assert.equal(direct('기약분수로 나타낸 것은?', ['1/2', '2/4', '3/6', '4/8']).status, 'ready')
  assert.equal(direct('이 비율과 같은 값은?', ['50%', '.5', '1/4', '1']).status, 'held')
  assert.equal(direct('다음 중 소수로 나타낸 값은?', ['0.5', '1/2', '1/4', '1']).status, 'ready')
  for (const prompt of [
    '다음 중 5보다 큰 수는?',
    '3보다 작은 수는?',
    '5 이상인 수는?',
    '5.5에 가장 가까운 수는?',
  ])
    assert.equal(direct(prompt).status, 'held', prompt)
  assert.equal(direct('6보다 큰 수는?', options, 'D').status, 'ready')
  assert.equal(direct('6보다 큰 수는?', options, 'C').status, 'held')
  assert.equal(direct('5.51에 가장 가까운 수는?', options, 'C').status, 'ready')
  assert.equal(direct('다음 중 5보다 큰 수가 아닌 것은?', options).status, 'ready')
  assert.equal(direct('측정값을 나누면?', ['1kg', '1g', '1m', '1cm']).status, 'ready')
})
test('multiple keys after punctuation or a repeated numeric choice never silently become one', () => {
  const start = '1. 전체 개수는?\n① 1 ② 4 ③ 9 ④ 12\n'
  for (const tail of [
    '정답 ②, 4',
    '정답 ②. ③도 정답입니다.',
    '정답 ②\n③도 정답입니다.',
    '정답 A or D',
    '정답 ② & ③',
  ]) {
    const raw = start + tail
    const result = splitNotes(raw)
    assert.equal(result.items.length, 0, tail)
    assert.equal(result.source, raw)
    assert.ok(result.problems.length, tail)
  }
  for (const tail of [
    '정답 ②, 조건을 만족한다.',
    '정답 ② 4',
    '정답 ②. ③은 계산을 잘못했다.',
    '정답 ②. ③은 정답이 아니다.',
  ])
    assert.equal(splitNotes(start + tail).items[0]?.key, 'B', tail)
})
test('an explicit second answer in a supplied note blocks imports before the model', async () => {
  for (const note of [
    '정답은 A와 C입니다.',
    '정답은 ①, ③입니다.',
    'B도 정답입니다.',
    '정답을 하나로 정할 수 없습니다.',
  ]) {
    const input = structuredClone(sample)
    input.workbook[0]!.note = note
    const direct = buildDirect(input)
    assert.equal(direct.status, 'held', note)
    assert.equal(direct.issues[0]?.code, 'ambiguous')
    const { model, events } = chapterModel()
    const result = await buildChapter(input, model)
    assert.equal(result.status, 'held')
    assert.deepEqual(events, [])
  }
  for (const note of [
    '정답은 A와 B가 아닙니다.',
    '정답이 없는 경우는 제외합니다.',
    '정답은 C입니다.',
  ]) {
    const input = structuredClone(sample)
    input.workbook[0]!.note = note
    assert.equal(buildDirect(input).status, 'ready', note)
  }
})

test('a later ambiguous question prevents even the first model call and preserves the entire input', async () => {
  const input = structuredClone(multi)
  input.workbook[1]!.prompt = '옳은 것을 모두 고르세요.'
  const original = structuredClone(input)
  const { model, events } = chapterModel()
  const result = await buildChapter(input, model)
  assert.equal(result.status, 'held')
  assert.deepEqual(result.issues, [{ number: 2, section: 2, code: 'ambiguous' }])
  assert.deepEqual(result.originals, original.workbook)
  assert.deepEqual(input, original)
  assert.deepEqual(events, [])
})
