import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseWorkbook } from '../core/workbook.ts'

const options = ['서울', '부산', '대구', '광주']
const samples = [
  ['1. 수도는?\n①서울②부산③대구④광주\n정답: ③', 1, 'C'],
  ['  9)   수도는?\r\n A. 서울  B. 부산\r\n C.대구   D. 광주\r\n 답 C', 9, 'C'],
  ['(12) 수도는?\nA) 서울\nB)부산\nC)대구\nD)광주\n정답 3', 12, 'C'],
  ['[4] 수도는?\n(A)서울 (B)부산 (C)대구 (D)광주\n[정답] ②', 4, 'B'],
  ['문 17. 수도는?\nⓐ 서울 ⓑ 부산 ⓒ 대구 ⓓ 광주\n정답 ⓐ', 17, 'A'],
  ['문제 5 수도는?\n가. 서울 나. 부산 다. 대구 라. 광주\n정답: 라', 5, 'D'],
  ['Q8. 수도는?\n1) 서울\n2) 부산\n3) 대구\n4) 광주\n정답 1', 8, 'A'],
  ['Ｑ ２３．　수도는？\r\n（Ａ）서울　（Ｂ）부산 （Ｃ）대구 （Ｄ）광주\r\n［정답］： Ｂ', 23, 'B'],
  ['문제 1. 수도는? ① 서울 ② 부산 ③ 대구 ④ 광주 정답: ②', 1, 'B'],
  ['2. 수도는?\n1) 서울 2) 부산 3) 대구 4) 광주\n답 D', 2, 'D'],
] as const
for (const [text, number, key] of samples)
  test('pasted labels and spacing: ' + text.split(/\r?\n/)[0], () => {
    assert.deepEqual(parseWorkbook(text), {
      items: [{ number, prompt: text.includes('？') ? '수도는？' : '수도는?', options, key }],
      problems: [],
    })
  })

test('numbered conditions, decimals, multiline choices and unmodified explanation text survive', () => {
  const prompt =
    '옳은 것은?\n1. 자료는 7개이다.\n1.5 이상만 고른다.\n<보기>\nㄱ. 평균\nㄴ. 합계\nㄷ. 개수'
  const note = '1.5는 １보다 커요.\n\n  ①  또는  ②를 확인해요.'
  for (const label of ['해설:', '풀이:', '[해설]']) {
    const text =
      '7. ' + prompt + '\n① ㄱ\n및 ㄴ\n② ㄴ ③ ㄷ\n④ 모두\n정답 3\n' + label + '  ' + note + '  '
    assert.deepEqual(parseWorkbook(text), {
      items: [{ number: 7, prompt, options: ['ㄱ\n및 ㄴ', 'ㄴ', 'ㄷ', '모두'], key: 'C', note }],
      problems: [],
    })
  }
})

const question = (n: number) => n + '. 도시를 고르세요.\n① 서울 ② 부산 ③ 대구 ④ 광주'

test('numbered reasoning stays with the answer until the next set of choices', () => {
  const note =
    '1. ①은 조건을 빠뜨렸어요.\n2. ③은 부호가 틀렸어요.\n1번은 예외예요.\n1) 확인해요.\n문제 3과 비교하면 달라요.'
  for (const answer of [
    '<details><summary>해설</summary>\n정답: ②\n' + note + '\n</details>',
    '정답: ②\n' + note,
    '정답: ②\n해설: ' + note,
    '  정답: ②\n  ' + note.replaceAll('\n', '\n  '),
  ]) {
    const result = parseWorkbook([question(1), answer, question(2), '정답 ④'].join('\n'))
    assert.deepEqual(result.problems, [], answer)
    assert.deepEqual(
      result.items.map((q) => [q.number, q.key, q.note?.replaceAll('\n  ', '\n')]),
      [
        [1, 'B', note],
        [2, 'D', undefined],
      ],
      answer,
    )
  }
})
test('inline answer endings and nested solution toggles own all numbered reasoning', () => {
  const note = '1. ①은 달라요.\n2. ④도 달라요.'
  for (const text of [
    question(1) + ' 정답 ②\n' + note,
    question(1) + '\n해설: ' + note + '\n정답 ②',
    '<details><summary>1. 도시를 고르세요.</summary>\n① 서울 ② 부산 ③ 대구 ④ 광주\n<details><summary>정답 및 해설</summary>\n정답: ②\n' +
      note +
      '\n</details>\n</details>',
  ]) {
    assert.deepEqual(
      parseWorkbook(text + '\n' + question(2) + '\n정답 ①'),
      {
        items: [
          { number: 1, prompt: '도시를 고르세요.', options, key: 'B', note },
          { number: 2, prompt: '도시를 고르세요.', options, key: 'A' },
        ],
        problems: [],
      },
      text,
    )
  }
})
test('multiple conditions belong to the stem even with choice-like labels', () => {
  for (const lines of [
    '(1) x>0\n(2) y>0\n(3) z>0',
    '1) x>0\n2) y>0',
    'ㄱ. x\nㄴ. y\nㄷ. z',
    '가. x\n나. y',
  ]) {
    const prompt = '다음 조건을 만족하는 것을 고르시오.\n' + lines
    for (const start of ['5. ', '5.\n'])
      assert.deepEqual(parseWorkbook(start + prompt + '\n① 서울 ② 부산 ③ 대구 ④ 광주\n정답: ③'), {
        items: [{ number: 5, prompt, options, key: 'C' }],
        problems: [],
      })
  }
})
test('a sequence of parenthesized constraints does not need a specific verb in the stem', () => {
  const prompt = '다음 조건에 해당하는 도시를 찾으시오.\n(1) 남쪽\n(2) 바다'
  assert.deepEqual(parseWorkbook('5. ' + prompt + '\n① 서울 ② 부산 ③ 대구 ④ 광주\n정답: ②'), {
    items: [{ number: 5, prompt, options, key: 'B' }],
    problems: [],
  })
})
test('parenthesized answers are tables and conflicts are reported by number', () => {
  for (const table of ['정답 1) ③ 2) ①', '정답: (1) ③ (2) ①', '1) ③, 2) ①']) {
    const result = parseWorkbook([question(1), question(2), table].join('\n'))
    assert.deepEqual(
      result.items.map((q) => q.key),
      ['C', 'A'],
      table,
    )
    assert.deepEqual(result.problems, [])
    const conflict = parseWorkbook([question(1), '정답 ②', question(2), table].join('\n'))
    assert.deepEqual(
      conflict.items.map((q) => q.number),
      [2],
    )
    assert.equal(conflict.problems[0]?.number, 1)
  }
})
test('common Korean answer endings and combined toggle titles', () => {
  for (const [answer, key, note] of [
    ['정답: 2번', 'B'],
    ['정답: ③, 이유예요.', 'C', '이유예요.'],
    ['정답은 ③이다.', 'C'],
    ['정답 ③번', 'C'],
    ['답 ③', 'C'],
    ['<details><summary>정답 및 해설</summary>\n정답: ②\n</details>', 'B'],
  ]) {
    assert.deepEqual(
      parseWorkbook(question(3) + '\n' + answer),
      {
        items: [{ number: 3, prompt: '도시를 고르세요.', options, key, ...(note ? { note } : {}) }],
        problems: [],
      },
      answer,
    )
  }
  for (const answer of [
    '정답: ①, ②',
    '정답 ③ 또는 ④',
    '정답 1) ③ 2)',
    '정답: 1. ③ 2.',
    '정답: ③, ④도 정답',
    '정답: ① / ②',
    '정답: ①, ②.',
    '정답: ③ 정답: ④',
    '정답 ①③',
    '정답 ③ 정답: ④',
    '**정답** ①, ③',
    '> 정답 ①③',
  ]) {
    const result = parseWorkbook(question(3) + '\n' + answer)
    assert.deepEqual(result.items, [], answer)
    assert.equal(result.problems[0]?.number, 3)
  }
})
test('embedded answer and solution labels in prompts stay literal', () => {
  for (const prompt of [
    '철수의 풀이: 2x+1=5이므로 x=2. 옳은 설명은?',
    '철수가 쓴 답: 3 중 옳은 것은?',
    '④에 대해 철수가 쓴 답: 3 중 옳은 것은?',
    '①~④ 중 정답: 3 중 옳은 것은?',
  ]) {
    assert.deepEqual(parseWorkbook('3. ' + prompt + ' ① 서울 ② 부산 ③ 대구 ④ 광주 정답: ②'), {
      items: [{ number: 3, prompt, options, key: 'B' }],
      problems: [],
    })
  }
})
for (const table of ['정답 1.③ 2.① 3.④', '1-③, 2-①, 3-④', '1 ③ 2 ① 3 ④', '[정답]\n1.③ 2.①\n3.④']) {
  test('trailing answer table ' + table, () => {
    const result = parseWorkbook([1, 2, 3].map(question).join('\n') + '\n\n' + table)
    assert.deepEqual(result.problems, [])
    assert.deepEqual(
      result.items.map((q) => q.key),
      ['C', 'A', 'D'],
    )
    assert.ok(result.items.every((q) => q.options[3] === '광주'))
  })
}

test('invalid blocks report the source line without hiding later valid questions', () => {
  const result = parseWorkbook(
    '단원 연습문제\n\n' +
      question(7) +
      ' ⑤ 인천 ⑥ 제주\n8. 세 개\n① 가 ② 나 ③ 다\n' +
      question(9) +
      '\n정답: ⑤\n' +
      question(10),
  )
  assert.deepEqual(result.items, [{ number: 10, prompt: '도시를 고르세요.', options }])
  assert.deepEqual(
    result.problems.map((p) => [p.line, p.number]),
    [
      [1, undefined],
      [3, 7],
      [5, 8],
      [9, 9],
    ],
  )
  assert.equal(
    result.problems[1]!.message,
    '7번은 보기가 6개예요. 4지선다와 5지선다만 넣을 수 있어요.',
  )
  assert.match(result.problems[2]!.message, /3개/)
  assert.match(result.problems[3]!.message, /정답/)
})
test('ambiguous numbers and invalid or unattached table answers are reported', () => {
  const result = parseWorkbook(
    [question(4), question(4), question(7), question(8), '정답 7.⑤ 8.③ 9.②'].join('\n'),
  )
  assert.deepEqual(
    result.items.map((q) => q.number),
    [8],
  )
  assert.ok(
    result.problems.some((p) => p.number === 4 && p.line === 3 && /중복|겹|두 번/.test(p.message)),
  )
  assert.ok(result.problems.some((p) => p.number === 7 && p.line === 9))
  assert.ok(result.problems.some((p) => p.number === 9 && p.line === 9))
})
test('empty options, malformed keys and conflicting answers are visible', () => {
  for (const text of [
    '1. 문제\n① 가 ② 나 ③ ④ 라',
    question(1) + '\n정답: Z',
    question(1) + '\n정답: 1\n정답: 2',
  ]) {
    const result = parseWorkbook(text)
    assert.equal(result.items.length, 0)
    assert.ok(result.problems.length)
  }
  const result = parseWorkbook(question(1) + '\n정답: 1\n이어서 쓴 해설')
  assert.equal(result.items[0]?.note, '이어서 쓴 해설')
})
test('at most 100 valid items are returned and every overflow has a line number', () => {
  const result = parseWorkbook(Array.from({ length: 102 }, (_, i) => question(i + 11)).join('\r\n'))
  assert.equal(result.items.length, 100)
  assert.deepEqual(
    result.problems.map((p) => [p.number, p.line]),
    [
      [111, 201],
      [112, 203],
    ],
  )
})

test('a decimal on its own line and numbered conditions are not answer keys or choices', () => {
  const prompt = '표에서 값을 고르세요.\n1.5\n1) 평균을 계산한다.\n2) 합계를 계산한다.'
  const result = parseWorkbook('7. ' + prompt + '\n① 하나 ② 둘 ③ 셋 ④ 넷')
  assert.deepEqual(result, {
    items: [{ number: 7, prompt, options: ['하나', '둘', '셋', '넷'] }],
    problems: [],
  })
})
test('a dangling answer label is reported without consuming the following question', () => {
  for (const rest of ['', '\n' + question(2)]) {
    const result = parseWorkbook(question(1) + '\n정답:' + rest)
    assert.deepEqual(
      result.items.map((q) => q.number),
      rest ? [2] : [],
    )
    assert.equal(result.problems[0]?.line, 3)
  }
})
test('numbers and words inside prompts and notes keep their literal meaning', () => {
  const result = parseWorkbook(
    '3. 다음 중 답 하나를 고르세요.\n① 가 ② 나 ③ 다 ④ 라\n[해설] 첫 줄\n이 답 하나만 가능해요.',
  )
  assert.deepEqual(result.problems, [])
  assert.equal(result.items[0]?.prompt, '다음 중 답 하나를 고르세요.')
  assert.equal(result.items[0]?.note, '첫 줄\n이 답 하나만 가능해요.')
})
test('a new question may switch labels after four numeric options', () => {
  const result = parseWorkbook(
    '4. 도시?\n1) 서울 2) 부산 3) 대구 4) 광주\n5) 도시?\n① 서울 ② 부산 ③ 대구 ④ 광주',
  )
  assert.deepEqual(
    result.items.map((q) => q.number),
    [4, 5],
  )
  assert.deepEqual(result.problems, [])
})

test('changing question punctuation after circled choices keeps the questions separate', () => {
  const result = parseWorkbook(question(1) + '\n2) 다음은?\n① 봄 ② 여름 ③ 가을 ④ 겨울')
  assert.deepEqual(
    result.items.map((q) => q.number),
    [1, 2],
  )
  assert.deepEqual(result.problems, [])
})
test('a fifth numeric choice before a circled answer cannot be read as a question', () => {
  const result = parseWorkbook('7. 도시?\n1) 서울\n2) 부산\n3) 대구\n4) 광주\n5) 인천\n정답: ③')
  assert.deepEqual(result.items, [
    { number: 7, prompt: '도시?', options: ['서울', '부산', '대구', '광주', '인천'], key: 'C' },
  ])
  assert.deepEqual(result.problems, [])
})
test('an invalid inline key cannot leak into the last option', () => {
  const result = parseWorkbook(question(1) + ' 정답 ⑥')
  assert.deepEqual(result.items, [])
  assert.match(result.problems[0]!.message, /정답/)
})
