import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reversesPermission } from '../core/permission.ts'
import { supportsSolution } from '../core/contrast.ts'

const ban = '다른 사람의 예약이 있는 책은 연장할 수 없다.'
const reversed = '다른 사람의 예약이 있는 책도 연장할 수 있으므로 연장 가능입니다.'
const options = ['연장 가능', '연장 불가', '관리자 확인 필요', '추가 비용 필요']

test('matching solution and blind check cannot reverse an explicit permission', () => {
  assert.equal(supportsSolution(reversed, options, 0, reversed, [ban]), false)
  const wrong = '재고가 있으면 구매할 수 없습니다.'
  assert.equal(
    supportsSolution(wrong, ['구매 불가', '구매 가능', '재고 조사', '주문 대기'], 0, wrong, [
      '재고가 있으면 구매할 수 있다.',
    ]),
    false,
  )
})

test('a chosen assertion is checked in its question context, except when asked for the false one', () => {
  const reason = '예약 여부에 따라 연장을 판단합니다.'
  const prompt = '다른 사람의 예약이 있는 책은 연장할 수 있나요?'
  assert.equal(supportsSolution(reason, options, 0, reason, [ban], prompt), false)
  assert.equal(
    supportsSolution(
      reason,
      options,
      0,
      reason,
      [ban],
      '다른 사람의 예약이 없는 책은 연장할 수 있나요?',
    ),
    true,
  )
  const claims = ['다른 사람의 예약이 있는 책은 연장할 수 있다.', ...options.slice(1)]
  assert.equal(supportsSolution(reason, claims, 0, reason, [ban], '옳은 것은?'), false)
  for (const question of [
    '옳지 않은 것은?',
    '사실이 아닌 것은?',
    '틀린 설명은?',
    '예외에 해당하는 것은?',
  ])
    assert.equal(supportsSolution(reason, claims, 0, reason, [ban], question), true, question)
})

test('alternative conditions, exceptions and quoted misconceptions are not assertions', () => {
  for (const solution of [
    '다른 사람의 예약이 없는 책은 연장할 수 있습니다.',
    '다른 사람의 예약이 있는 책도 허가를 받으면 연장할 수 있습니다.',
    '다른 사람의 예약이 있는 책은 연장할 수 있다는 말은 틀립니다.',
    '다른 사람의 예약이 있는 책도 연장할 수 있으므로 가능하다는 설명은 잘못됐어요.',
    '다른 사람의 예약이 있는 책도 반납할 수 있습니다.',
  ])
    assert.equal(supportsSolution(solution, options, 0, solution, [ban]), true, solution)
})

test('negative premises and exception words do not exempt explicit permission claims', () => {
  const claim = '예외 없이 다른 사람의 예약이 있는 책도 연장할 수 있습니다.'
  const prompt = '연체되지 않은 상태에서 다른 사람의 예약이 있는 책은 연장할 수 있나요?'
  assert.equal(supportsSolution(reversed, options, 0, reversed, [ban], prompt), false)
  assert.equal(reversesPermission([ban], [claim]), true)
  assert.equal(reversesPermission(['예외 없이 ' + ban], [reversed]), true)
  assert.equal(reversesPermission([ban], ['다만 주의하세요.', reversed]), true)
  assert.equal(reversesPermission([ban, '다만 승인을 받으면 반납할 수 있다.'], [claim]), true)
  assert.equal(reversesPermission([ban], [reversed], '연체되지 않은 경우, 맞는 것은?'), true)
  assert.equal(
    reversesPermission([ban], [reversed], '자료를 읽고 옳지 않은 설명을 고르시오.'),
    false,
  )
  assert.equal(
    reversesPermission(
      ['인증되지 않은 회원은 접근할 수 없다.'],
      ['인증되지 않은 회원도 접근할 수 있다.'],
    ),
    true,
  )
})

test('another cited permission for the same action can qualify the general rule', () => {
  const explanation = '승인을 받은 경우이므로 다른 사람의 예약이 있는 책도 연장할 수 있습니다.'
  const claims = ['다른 사람의 예약이 있는 책은 연장할 수 있다.', ...options.slice(1)]
  for (const prefix of ['다만 ', '그러나 ', '하지만 ', '']) {
    const exception = prefix + '승인을 받은 경우에 한해 연장할 수 있다.'
    assert.equal(
      supportsSolution(
        explanation,
        claims,
        0,
        explanation,
        [ban, exception],
        '승인을 받았다. 맞는 것은?',
      ),
      true,
      exception,
    )
  }
})

test('a quoted causal premise does not override a correction in the conclusion', () => {
  const correction =
    '다른 사람의 예약이 있는 책도 연장할 수 있으므로 가능하다고 착각하기 쉽지만 실제로는 연장 불가입니다.'
  assert.equal(reversesPermission([ban], [correction]), false)
  assert.equal(
    reversesPermission(
      [ban],
      ['“다른 사람의 예약이 있는 책은 연장할 수 있다.”라는 주장은 틀렸다.'],
    ),
    false,
  )
})

test('opposite permissions for different conditions do not excuse reversing either rule', () => {
  const rules = ['승인이 있으면 출입할 수 있다.', '승인이 없으면 출입할 수 없다.']
  const choices = ['출입 가능', '출입 불가', '별도 확인', '등록 필요']
  const reason = '승인 여부에 따라 출입을 판단합니다.'
  assert.equal(
    supportsSolution(reason, choices, 0, reason, rules, '승인이 없으면 출입할 수 있나요?'),
    false,
  )
  assert.equal(
    supportsSolution(reason, choices, 0, reason, rules, '임시 승인이 없으면 출입할 수 있나요?'),
    true,
  )
  for (const [solution, selected] of [
    ['승인이 없으면 출입할 수 있습니다.', 0],
    ['승인이 있으면 출입할 수 없습니다.', 1],
  ] as const) {
    const valid = rules[selected]!
    assert.equal(supportsSolution(valid, choices, selected, valid, rules), true, valid)
    assert.equal(supportsSolution(solution, choices, selected, solution, rules), false, solution)
    assert.equal(reversesPermission(rules.toReversed(), [solution]), true)
  }
  for (const solution of [
    '승인이 있으면 출입할 수 있습니다. 승인이 없으면 출입할 수 없습니다.',
    '임시 승인이 없으면 출입할 수 있습니다.',
    '승인이 없으면 관리자가 동행할 때만 출입할 수 있습니다.',
    '승인이 없으면 출입 신청을 할 수 있습니다.',
  ])
    assert.equal(reversesPermission(rules, [solution]), false, solution)
  assert.equal(
    reversesPermission(
      [...rules, '승인이 없으면 출입할 수 있다.'],
      ['승인이 없으면 출입할 수 있습니다.'],
    ),
    false,
  )
})

test('an explicitly recovered input value in an inverse check is not a second proposed answer', () => {
  const solution = '총길이는 한 장의 길이에 장수를 곱해 8 × 6 = 48cm입니다.'
  const choices = ['8cm', '14cm', '24cm', '32cm', '48cm']
  const rules = ['총길이는 한 장의 길이에 장수를 곱해 구한다.']
  const prompt = '길이가 8cm인 종이 여섯 장을 겹치지 않게 이으면 총길이는?'
  const check = (reason: string) => supportsSolution(solution, choices, 4, reason, rules, prompt)
  assert.equal(check('총길이 48cm를 장수로 나누면 문제에 나온 한 장의 길이 8cm입니다.'), true)
  assert.equal(check('총길이에 장수를 곱하므로 정답은 8cm입니다.'), false)
  assert.equal(check('총길이는 한 장의 길이에 장수를 곱해 8cm입니다.'), false)
  for (const premise of ['18cm', '1.8cm', '-8cm']) {
    const inverse = '총길이 48cm를 장수로 나누면 문제에 나온 한 장의 길이 8cm입니다.'
    assert.equal(
      supportsSolution(solution, choices, 4, inverse, rules, prompt.replace('8cm', premise)),
      false,
      premise,
    )
  }
})

test('a numeric answer cannot be chosen for proximity unless the question calls for it', () => {
  const explanation = '묶음별 무게를 나누면 13 ÷ 2 = 6.5kg이므로 가장 가까운 보기 7kg을 고릅니다.'
  const choices = ['5kg', '7kg', '8kg', '10kg']
  const check = (ask: string) =>
    supportsSolution(explanation, choices, 1, explanation, ['전체 무게를 묶음 수로 나눈다.'], ask)
  assert.equal(check('두 묶음의 전체 무게가 13kg일 때 한 묶음의 무게는?'), false)
  assert.equal(check('두 묶음의 전체 무게가 13kg일 때 한 묶음의 무게에 가장 가까운 것은?'), true)
})

test('a ban stated with an object and a plain verb ending is still reversed by its opposite', () => {
  const rule = '전시실에서는 사진 촬영을 금지한다.'
  assert.equal(reversesPermission([rule], ['전시실에서는 사진 촬영을 허용합니다.']), true)
  assert.equal(reversesPermission([rule], ['전시실에서는 사진 촬영을 금지합니다.']), false)
  assert.equal(reversesPermission([rule], ['전시실에서는 음식 반입을 허용한다.']), false)
})
