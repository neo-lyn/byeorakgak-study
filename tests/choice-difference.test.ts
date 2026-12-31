import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choiceDifference } from '../core/choices.ts'

test('the changed item is shared by the local explanation and the revision scope', () => {
  for (const link of [' – ', ' — ', ' → ', ', ']) {
    const mine = ['계량', '검토', '표'].join(link)
    const correct = ['계량', '검토', '목차'].join(link)
    assert.deepEqual(choiceDifference(mine, correct), {
      index: 2,
      selected: '표',
      correct: '목차',
      shared: ['계량', '검토'],
    })
  }
})

test('partial statements, numeric groups, mismatched order and separators do not align', () => {
  for (const [a, b] of [
    ['1,000', '1,100'],
    ['서술, 주의', '서술, 결론'],
    ['첫째 – 둘째', '첫째 → 둘째'],
    ['개수 – 합계', '합계 – 개수'],
    ['위치 –  – 이름', '위치 – 좌표 – 이름'],
    ['위치 – 좌표', '위치 – 좌표'],
    ['도구 – 행위', '도구 – 행위 – 방법'],
  ] as const)
    assert.equal(choiceDifference(a, b), undefined)
})

test('a delimiter inside a formula, caption or sentence must not split an answer', () => {
  for (const [mine, key] of [
    ['$f(x, 1)$, $g(x, 2)$', '$f(x, 1)$, $g(x, 3)$'],
    ['평균(합계, 개수), 중앙값(정렬)', '평균(합계, 범위), 중앙값(정렬)'],
    ['`sum(a, b)`, 값, 결과', '`sum(a, c)`, 값, 결과'],
    ['<b>같이 → 걷기</b>', '<b>같이 → 뛰기</b>'],
    ['이름, 소속, 나이를 씁니다.', '이름, 소속, 나이를 지웁니다.'],
    ['이름, “소속, 주소”, 안내', '이름, “소속, 전화”, 안내'],
  ] as const)
    assert.equal(choiceDifference(mine, key), undefined)
})

test('one changed numeric argument in a simple call identifies its position, not a broken formula', () => {
  assert.deepEqual(choiceDifference('rotate(12, 0.75)', 'rotate(10,0.75)'), {
    kind: 'argument',
    index: 0,
    selected: '12',
    correct: '10',
    shared: ['0.75'],
  })
  for (const [a, b] of [
    ['rotate(12,0.75)', 'shift(10,0.75)'],
    ['rotate(12,0.75)', 'rotate(10,0.5)'],
    ['move(1, min(2,3))', 'move(1, min(2,4))'],
    ['scale(1, p=0.1)', 'scale(1, p=0.2)'],
    ['scale(1, 0.50)', 'scale(1, 0.5)'],
  ] as const)
    assert.equal(choiceDifference(a, b), undefined)
})
