import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { splitNotes } from '../core/notes.ts'
import { parseWorkbook } from '../core/workbook.ts'
import { grade, type Answers } from '../core/assessment.ts'
import { buildDirect } from '../core/direct.ts'
import { indexText } from '../core/sources.ts'
import { parseMarkup } from '../core/markup.ts'
import { estimate, sectionsOf } from '../core/outline.ts'

const example = readFileSync(new URL('../examples/note.md', import.meta.url), 'utf8')
const choices = '① 봄 ② 여름 ③ 가을 ④ 겨울'
const stems = ['3.', '3)', '3번.', '3번', '문제 03.', 'Q3.', 'Ｑ３．']
const layouts = [
  choices,
  choices.replace(/ (?=[②③④])/g, '\n'),
  '① 봄<br>② 여름<br />③ 가을<br/>④ 겨울',
  '- ① 봄\n\n- ② 여름\n- ③ 가을\n- ④ 겨울',
  '```\n① 봄\n② 여름\n③ 가을\n④ 겨울\n```',
]
const answers = ['정답 ③', '정답: ③.', '정답 ③. 선선해요.', '교재 정답 ③', '[정답] ③', '정답： ③.']

test('a key following an inline explanation stays separate from the note and last option', () => {
  for (const key of ['정답 ②', 'Answer: B', '**Answer:** b']) {
    const text = '1. 더운 계절은?\n' + choices + ' 해설: 여름은 더워요.\n' + key
    assert.deepEqual(parseWorkbook(text), {
      items: [
        {
          number: 1,
          prompt: '더운 계절은?',
          options: ['봄', '여름', '가을', '겨울'],
          key: 'B',
          note: '여름은 더워요.',
        },
      ],
      problems: [],
    })
  }
})

test('a key at the start of an explanation must agree with the answer line', () => {
  const stem = '1. 더운 계절은?\n' + choices + ' 해설: '
  for (const pair of ['정답 ①\nAnswer: B', 'Answer: A\n정답 ②']) {
    const text = stem + pair
    const result = splitNotes(text)
    assert.deepEqual(result.items, [])
    assert.equal(result.source, text)
    assert.ok(result.problems.length)
  }
  assert.equal(splitNotes(stem + '정답 ②\nAnswer: B').items[0]?.key, 'B')
})

test('an extra key is not erased when the selected option is repeated', () => {
  for (const key of ['정답 ② 여름 Answer: A', '정답 ② 여름 정답 ①', '정답 ② 여름 또는 ③']) {
    const text = '1. 더운 계절은?\n' + choices + '\n' + key
    const result = splitNotes(text)
    assert.deepEqual(result.items, [], key)
    assert.equal(result.source, text)
    assert.ok(result.problems.length)
  }
})

test('a parenthesized alternative cannot identify a single key', () => {
  const result = splitNotes('1. 더운 계절은?\n' + choices + '\nAnswer: B (or C)')
  assert.deepEqual(result.items, [])
  assert.ok(result.problems.length)
})

test('English keys must be standalone labels and must agree with other answers', () => {
  const stem = '1. 더운 계절은?\n' + choices
  const single = splitNotes(stem + '\nAnswer: B')
  assert.equal(single.items[0]?.key, 'B')
  assert.equal(single.items[0]?.options[3], '겨울')
  for (const pair of [
    '정답 ②\nAnswer: A',
    'Answer: A\n정답 ②',
    'Answer: A or B',
    '정답 ② Answer: A',
  ]) {
    const text = stem + '\n' + pair
    const result = splitNotes(text)
    assert.deepEqual(result.items, [])
    assert.ok(result.problems.length)
    assert.equal(result.source, text)
  }
  const prose = splitNotes(stem + ' Answer: B라는 문구\n정답 ①')
  assert.equal(prose.items[0]?.options[3], '겨울 Answer: B라는 문구')
  assert.equal(prose.items[0]?.key, 'A')
})

const samples: string[] = [example]
for (const [i, start] of stems.entries()) {
  const title = start + (i % 2 ? '' : ' 어느 계절인가요?')
  const wrapped = [
    '# ' + title,
    '###### ' + title,
    '**' + title + '**',
    '- ' + title,
    '<details><summary>' + title + '</summary>',
    title,
    '## ' + title,
  ][i]!
  const indent = i === 3 ? '  ' : ''
  const text =
    wrapped +
    '\n' +
    [
      ...(i % 2 ? ['어느 계절인가요?'] : []),
      layouts[i % layouts.length]!,
      answers[i % answers.length]!,
    ]
      .join('\n')
      .replace(/^/gm, indent) +
    (i === 4 ? '\n</details>' : '')
  samples.push(text)
  test('both parsers recognise ' + wrapped, () => {
    const expected = {
      number: 3,
      prompt: '어느 계절인가요?',
      options: ['봄', '여름', '가을', '겨울'],
      key: 'C',
      ...(i === 2 ? { note: '선선해요.' } : {}),
    }
    assert.deepEqual(parseWorkbook(text), { items: [expected], problems: [] })
    assert.deepEqual(splitNotes(text).items, [expected])
  })
}
const concepts =
  '## 1. 표본이란\r\n  일부만 살펴봐요.  \r\n- [ ] 1. 확인해요\r\n관련: 1장 1, 3, 7번\r\n<details><summary>Q. 무엇인가요?</summary>답은 ③이에요.</details>\r\n본문에서 ①과 ②, ③과 ④를 비교해요.\r\n'
const short = Array.from(
  { length: 6 },
  (_, i) =>
    i + 1 + '. ' + (i % 2 ? '알맞은 값은 ____입니다.' : '한 해의 첫 달은?') + '\r\n정답: 1월\r\n',
).join('')
samples.push(concepts, concepts + short)
test('concepts, ordinary toggles, checklists and short answers keep CRLF and spaces', () => {
  assert.deepEqual(splitNotes(concepts), { source: concepts, items: [], problems: [] })
  assert.deepEqual(splitNotes(concepts + short), {
    source: concepts + short,
    items: [],
    problems: [{ line: 7, message: '보기가 없는 문제 6개는 개념 자료에 그대로 뒀어요.' }],
  })
})
const q = (n: number) => n + '. 계절은?\n' + choices

test('2,048 seeded mixed notes preserve every concept, stem, option, key and explanation', (t) => {
  let seed = 0x472031
  function pick<T>(values: T[]): T {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return values[Math.floor((seed / 2 ** 32) * values.length)]!
  }
  const start = performance.now()
  for (let run = 0; run < 2048; run++) {
    const concept = '# 기온 ' + run + '\n지역별 기록을 읽어요.\n'
    const end = '## 정리\n다음 관측을 준비해요.'
    const passage = pick(['', '관측 지점 ' + run])
    const input = [concept.trimEnd()]
    if (passage) input.push('[1~2]', passage)
    const table = pick(['', '', '', '정답 (1) % (2) %', '1) %, 2) %', '정답표 1.% 2.%', '1%2%'])
    const keys: string[] = []
    const expected = [1, 2].map((number) => {
      const title = pick([
        number + '.',
        number + ')',
        '문제 ' + number,
        'Q' + number + '.',
        '(' + number + ')',
        '[' + number + ']',
        number + '번',
      ])
      const stem = pick([
        '옳은 것은?',
        '철수의 풀이: 2x=4. 맞는 것은?',
        '민지가 쓴 답: 3. 다음 조건을 보고 고르시오.',
      ])
      const condition = pick([
        '',
        '(1) x>0\n(2) y>0',
        '1) 낮\n2) 밤',
        '가. 기온\n나. 습도',
        'ㄱ. x\nㄴ. y\nㄷ. z',
      ])
      const prompt = [stem, condition].filter(Boolean).join('\n')
      const options = ['봄', '여름', '가을', '겨울'].map((s) => s + number)
      const labels = pick(['①②③④', 'ABCD', '1234', '가나다라'])
      const separator = pick([' ', '\n', '<br>'])
      const layout = options
        .map((o, i) => labels[i] + (labels === '①②③④' ? ' ' : labels === '1234' ? ') ' : '. ') + o)
        .join(separator)
      const index = pick([0, 1, 2, 3])
      const circle = '①②③④'[index]!
      keys.push(circle)
      const key = 'ABCD'[index]!
      const note = pick([
        '1. ①은 낮이에요.\n2. ③은 밤이에요.',
        '문제 3과 비교하면 달라요.\n1번은 ②와 달라요.',
        '1) ③을 살펴봐요.\n2) ④도 봐요.',
      ])
      const answer = pick([
        '정답: ' + (index + 1) + '번',
        '정답은 ' + circle + '이다.',
        '답 ' + circle,
        '정답 ' + circle + '번',
        '정답: ' + circle + ',',
      ])
      const titleLine = title + ' ' + prompt
      const solution = table ? '풀이: ' + note : answer + '\n' + note
      const shape = pick(['plain', 'nested', 'outer', 'bullet'])
      if (shape === 'outer')
        input.push(
          '<details><summary>' + title + ' ' + stem + '</summary>',
          ...(condition ? [condition] : []),
          layout,
          solution,
          '</details>',
        )
      else if (shape === 'nested')
        input.push(
          titleLine,
          layout,
          '<details><summary>' + pick(['해설', '정답 및 해설']) + '</summary>',
          solution,
          '</details>',
        )
      else if (shape === 'bullet')
        input.push('- ' + [titleLine, layout, solution].join('\n').replaceAll('\n', '\n  '))
      else input.push(titleLine, layout, solution)
      return { number, prompt: passage ? passage + '\n\n' + prompt : prompt, options, key, note }
    })
    if (table) input.push(table.replace('%', keys[0]!).replace('%', keys[1]!))
    input.push(end)
    const text = input.join('\n')
    const result = splitNotes(text)
    // Only markup, question/choice markers and table syntax may disappear.
    assert.deepEqual(result.problems, [], text)
    assert.deepEqual(result.items, expected, text)
    assert.equal(result.source.replace(/\n+/g, '\n'), concept + end, text)
  }
  const elapsed = performance.now() - start
  t.diagnostic(elapsed.toFixed(1) + ' ms')
})
const shortOptions = '1. 고르세요.\n①가 ②나 ③다 ④라\n정답 ③'
samples.push(shortOptions)
test('one-letter choices may touch their circled markers', () => {
  assert.deepEqual(splitNotes(shortOptions).items[0]?.options, ['가', '나', '다', '라'])
})
const outside =
  '## 1. 새싹\n초록빛이에요.\n## 2. 계절\n- **3번.** 계절은?\n' +
  choices +
  '\n정답 ①\n## 다른 개념\n낙엽이 져요.'
const inside = '1. 계절은?\n① 봄 ② 여름 ③ 가을 ④ 겨울\n정답 ②. 덥고 습해요.\n\n[정답]\n\n1②'
const literals =
  '1. 코드의 결과는?\n```r\n  print("①")\n[1] "①"\n```\n① `x == "②"` ② $y=2$ ③ x \\| y ④ D. 값\n정답 ③'
const multilineShort = '## 2번\n가장 더운 계절은?\n## 3번\n봄 다음에는 (   )이 와요.'
samples.push(outside, inside, literals, multilineShort)
test('bullet prefixes, bold numbers, blank lines and split short questions', () => {
  assert.deepEqual(splitNotes(outside).items, [
    { number: 3, prompt: '계절은?', options: ['봄', '여름', '가을', '겨울'], key: 'A' },
  ])
  assert.equal(splitNotes(inside).items[0]?.note, '덥고 습해요.')
  assert.equal(
    splitNotes(multilineShort).problems[0]?.message,
    '보기가 없는 문제 2개는 개념 자료에 그대로 뒀어요.',
  )
})
test('markers in prompt code and mixed label alphabets are literal', () => {
  const result = splitNotes(literals)
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.items[0]?.options, ['`x == "②"`', '$y=2$', 'x \\| y', 'D. 값'])
  assert.match(result.items[0]!.prompt, /print\("①"\)/)
})
test('a concept heading is retained when it also owns non-question content', () => {
  const text =
    '## 한 해\n<details><summary>1. 계절은?</summary>' +
    choices +
    '<br>정답 ①</details>\n사계절이 있어요.'
  assert.equal(splitNotes(text).source, '## 한 해\n\n사계절이 있어요.')
})
const prose = '## 1. 달력\n첫째 줄은 ① 봄 ② 여름 ③ 가을 ④ 겨울을 소개해요.\n'
const escaped = '\\[3\\] 달은?\n① `a | b` ② $x=2$ ③ a \\~ b ④ x == 4\n\\[정답\\] ④'
const conceptsThenQuestion = '1. 계절 이야기\n사계절이 있어요.\n' + q(2)
const noKey = q(1) + '\n③. 답처럼 보이는 문장'
const reference = '## 1. 달력 읽기\n①은 첫 주를 가리켜요.\n②는 둘째 주를 가리켜요.\n'
const nested =
  '## 1. 계절은?\n' +
  choices +
  '\n정답 ②. 비가 와요.\n### 덧붙임\n②와 ④를 비교해요.\n## 새 주제\n날씨를 기록해요.'
const snippets = '1. 출력은?\n```r\n> print(x)\n[1] 3\n  ① 글자\n```\n' + choices + '\n정답 ①'
samples.push(reference + q(1), nested, snippets)
test('numbered concepts with references do not invalidate a later real question', () => {
  const parsed = splitNotes(reference + q(1))
  assert.deepEqual(parsed.problems, [])
  assert.equal(parsed.source, reference)
  assert.equal(parsed.items[0]?.prompt, '계절은?')
  assert.equal(splitNotes(nested).items[0]?.note, '비가 와요.\n### 덧붙임\n②와 ④를 비교해요.')
  assert.ok(splitNotes(snippets).items[0]?.prompt.includes('  ① 글자'))
})
test('answer keys from a compact table agree with or supply every question key', () => {
  const text = [q(1), '정답 ③', q(2), q(3), '1③2①3④'].join('\n')
  for (const result of [splitNotes(text), parseWorkbook(text)]) {
    assert.deepEqual(result.problems, [])
    assert.deepEqual(
      result.items.map((item) => item.key),
      ['C', 'A', 'D'],
    )
  }
})
const danglingRange = '[8~9]\n기록이 없어요.'
samples.push(prose, escaped, conceptsThenQuestion, noKey, danglingRange)
test('prose with four references stays out of the choices', () => {
  assert.deepEqual(splitNotes(prose), { source: prose, items: [], problems: [] })
  assert.equal(splitNotes(conceptsThenQuestion).source, '1. 계절 이야기\n사계절이 있어요.\n')
  assert.equal(splitNotes(danglingRange).source, danglingRange)
  assert.equal(splitNotes(noKey).items[0]?.key, undefined)
})
test('escaped brackets match as markers and punctuation in choices stays verbatim', () => {
  assert.deepEqual(splitNotes(escaped).items, [
    { number: 3, prompt: '달은?', options: ['`a | b`', '$x=2$', 'a \\~ b', 'x == 4'], key: 'D' },
  ])
})
test('an unnumbered heading that only groups questions does not make an empty book section', () => {
  const source = '# 기온\n바깥 기온을 재요.\n'
  const text = source + '## 연습문제\n' + q(1) + '\n정답 ②'
  assert.equal(splitNotes(text).source, source)
})
const explanation = '① 봄은 따뜻해요. ②와 ④는 달라요.\n- ③ 가을은 선선해요.\n- ④ 겨울은 추워요.'
for (const indent of ['  ', '   ', '    ', '\t']) {
  const text =
    '- **1번. 계절은?**\n' +
    (choices + '\n③. ' + explanation).replace(/^/gm, indent) +
    '\n다음 지역의 기록\n' +
    q(2) +
    '\n정답 ②'
  samples.push(text)
  test(
    'dedented context and grouped explanations with ' + indent.length + ' indentation characters',
    () => {
      const { items, problems } = splitNotes(text)
      assert.deepEqual(problems, [])
      assert.equal(items[0]?.key, 'C')
      assert.equal(items[0]?.note, explanation)
      assert.equal(items[1]?.prompt, '다음 지역의 기록\n\n계절은?')
    },
  )
}
const details =
  '<details><summary>1. 계절은?</summary>' +
  choices +
  '<br>③. 낙엽이 져요.</details>\n두 번째 지역\n' +
  q(2) +
  '\n정답 ④\n## 개념 정리\n잎이 져요.'
samples.push(details)
test('only the next prompt gets text outside a closed toggle', () => {
  const { items, source, problems } = splitNotes(details)
  assert.deepEqual(problems, [])
  assert.equal(items[0]?.note, '낙엽이 져요.')
  assert.equal(items[1]?.prompt, '두 번째 지역\n\n계절은?')
  assert.equal(source, '## 개념 정리\n잎이 져요.')
})
const code =
  '1. 출력은?\n```r\n  x <- 3\n> x\n[1] 3\n```\n```\n① x == 1 | x == 2\n② x ~ y\n   + z\n③ $x=3$\n④ `x == 4`\n```\n정답 ③\n```r\n  print(x)\n[1] 3\n```'
samples.push(code)
test('fenced code and multiline options keep indentation, operators and output', () => {
  assert.deepEqual(splitNotes(code).items, [
    {
      number: 1,
      prompt: '출력은?\n```r\n  x <- 3\n> x\n[1] 3\n```',
      options: ['x == 1 | x == 2', 'x ~ y\n   + z', '$x=3$', '`x == 4`'],
      key: 'C',
      note: '```r\n  print(x)\n[1] 3\n```',
    },
  ])
})
for (const range of [
  '## 2~4번 공통 지문',
  '2∼4번',
  '[2~4]',
  '※ 다음을 보고 2~4번에 답하시오',
  '\\[2\\~4\\]',
]) {
  const text =
    range +
    '\n기온 $x$\n| 계절 | 값 |\n| --- | --- |\n| 봄 | 12 |\n' +
    q(2) +
    '\n' +
    q(4) +
    '\n2①4-④'
  samples.push(text)
  test('shared passage reports missing numbers for ' + range, () => {
    const result = splitNotes(text)
    assert.equal(result.problems.length, 1)
    assert.match(result.problems[0]!.message, /3번/)
    assert.deepEqual(
      result.items.map((x) => x.key),
      ['A', 'D'],
    )
    assert.ok(
      result.items.every(
        (x) => x.prompt.startsWith('기온 $x$') && x.prompt.endsWith('12 |\n\n계절은?'),
      ),
    )
  })
}
const table = [q(1), '정답 ③', q(2), '[정답] ②', q(3), '## 정답표', '1③ 2①', '3④'].join('\n')
samples.push(table)
test('matching keys coalesce and disagreement invalidates only that item', () => {
  const result = splitNotes(table)
  assert.deepEqual(
    result.items.map((x) => x.key),
    ['C', 'D'],
  )
  assert.equal(result.problems.length, 1)
  assert.equal(result.problems[0]?.line, 10)
  assert.match(result.problems[0]!.message, /②.*①/)
  assert.ok(result.source.includes(q(2)))
})
const large = Array.from(
  { length: 100 },
  (_, i) => q(i + 1) + '\n정답 ①. ' + '꽃이 피어요. '.repeat(48),
).join('\n')
samples.push(large)
test('a 40k-character chapter fits in 100 ms and keeps the 101st question in source', (t) => {
  assert.ok(large.length >= 40000)
  const start = performance.now()
  const result = splitNotes(large)
  const elapsed = performance.now() - start
  t.diagnostic(elapsed.toFixed(2) + ' ms')
  assert.ok(elapsed < 100)
  assert.equal(result.items.length, 100)
  const overflow = splitNotes(large + '\n' + q(101))
  assert.equal(overflow.items.length, 100)
  assert.ok(overflow.source.includes(q(101)))
  assert.equal(overflow.problems[0]?.number, 101)
  const source = indexText('계절.md', Buffer.from('봄에는 꽃이 피어요.'))
  assert.equal(estimate(sectionsOf(source), result.items), 204)
  assert.equal(
    buildDirect({
      source,
      course: '자연',
      chapter: '계절',
      workbook: [...result.items, { ...result.items[0]!, number: 101 }],
    }).status,
    'held',
  )
})
test('the sample makes a ready book with its tables, passage, keys and explanations', () => {
  const { source, items, problems } = splitNotes(example)
  assert.deepEqual(problems, [])
  assert.equal(items.length, 5)
  assert.doesNotMatch(source, /정답|공통 지문|지우/)
  assert.ok(parseMarkup(source).some((b) => b.type === 'table'))
  const result = buildDirect({
    course: '과학',
    chapter: '속력',
    source: indexText('note.md', Buffer.from(source)),
    workbook: items,
  })
  assert.equal(result.status, 'ready')
  const qs = result.lesson.questions
  assert.deepEqual(
    qs.map((x) => x.correctId),
    ['w1-2', 'w2-4', 'w3-1', 'w4-3', 'w5-2'],
  )
  assert.deepEqual(
    qs.map((x) => parseMarkup(x.prompt).some((b) => b.type === 'table')),
    [false, true, true, true, false],
  )
  assert.match(qs[3]!.solution, /25\/60/)
})
test('every content line in the samples is accounted for', () => {
  for (const text of samples) {
    const { source, items, problems } = splitNotes(text)
    const output = [source, ...items.flatMap((x) => [x.prompt, ...x.options, x.note])].join('\n')
    for (const [i, raw] of text.split(/\r?\n/).entries()) {
      if (source.includes(raw) || problems.some((p) => p.line === i + 1)) continue
      const line = raw
        .replace(/<\/?(?:details|summary|br)\s*\/?>/g, ' ')
        .replaceAll('**', '')
        .replaceAll('\\[', '[')
        .replaceAll('\\]', ']')
        .replace(/^\[\d+\] /, '')
        .trim()
      if (/^(?:#*\s*정답표|\[정답\]|\x60{3})$/.test(line)) continue
      if (/^(?:## )?(?:※ 다음을 보고 )?\[?\d+\\?[~∼]\d+/.test(line)) continue
      if (/^\d+[①-④]/.test(line)) {
        for (const entry of line.matchAll(/(\d+)-?([①-④])/g)) {
          const number = Number(entry[1])
          const key = items.find((item) => item.number === number)?.key
          assert.equal(key, 'ABCD'['①②③④'.indexOf(entry[2]!)])
        }
        continue
      }
      const content = line
        .replace(/^[# -]*(?:문제\s*|[QＱ])?[0-9０-９]+번?[.)．]?\s*/, '')
        .replace(/(?:교재 )?\[?정답\]?[：:]?\s*[①-④]\.?/g, '')
        .replace(/^[- ]+/, '')
      for (const chunk of content.split(/[①-④]/)) {
        const value = chunk.trim().replace(/^\. /, '')
        if (value) assert.ok(output.includes(value), 'Missing ' + value + ' on line ' + (i + 1))
      }
    }
  }
})
test('indented answers stop at the dedent and retain the next context', () => {
  const text = q(1) + '\n  ③. 선선해요.\n  ②와 ④는 달라요.\n다른 지역의 기온\n' + q(2) + '\n정답 ①'
  const { items } = splitNotes(text)
  assert.equal(items[0]?.note, '선선해요.\n  ②와 ④는 달라요.')
  assert.equal(items[1]?.prompt, '다른 지역의 기온\n\n계절은?')
})
test('a numbered concept cannot take a later lower-numbered question or a shared passage', () => {
  const text = '3. 변화\n달이 바뀌어요.\n1. 계절을 골라요.\n' + choices + '\n정답 ③'
  assert.equal(splitNotes(text).items[0]?.number, 1)
  const grouped = '[1~2]\n기록\n1) 계절은?\n' + choices + '\n2) 계절은?\n' + choices + '\n1①2②'
  assert.deepEqual(
    splitNotes(grouped).items.map((q) => q.prompt),
    ['기록\n\n계절은?', '기록\n\n계절은?'],
  )
})

test('seeded Notion exports preserve stems, options, explanations and the next concept', (t) => {
  const titles = [
    '정답',
    '답',
    '해설',
    '풀이',
    '정답 보기',
    '정답 확인',
    '정답 및 해설',
    '정답과 해설',
    '정답/해설',
  ]
  const answers = [
    '정답 %',
    '[정답] %',
    '교재 정답 %',
    '정답은 %이다.',
    '**정답: %**',
    '**정답** %',
    '**정답:** %',
    '__정답__ %',
    '> 정답 %',
    '- 정답 %',
    ...titles.flatMap((title) =>
      ['%', '%.', '**정답: %**', '정답 %'].map((key) => '- ' + title + '\n\n    ' + key),
    ),
    '| 번호 | 정답 |\n| --- | --- |\n| 1 | % |\n| 2 | % |',
    '| 1 | 2 |\n| --- | --- |\n| % | % |',
    '| 1 | % | 2 | % |',
    '<table><tr><th>번호</th><th>정답</th></tr><tr><td>1</td><td>%</td></tr><tr><td>2</td><td>%</td></tr></table>',
    '<table>\n<tr><td>1</td><td>2</td></tr>\n<tr><td>%</td><td>%</td></tr>\n</table>',
    '<table><tr><td>1</td><td>%</td><td>2</td><td>%</td></tr></table>',
  ]
  const options = ['가격이 오른다.', '수량이 준다.', '비율을 곱한다.', '순서가 편하다.']
  const rows = options.map((o, i) => '①②③④'[i] + ' ' + o)
  const marked = (marks: string, end: string, gap: string) =>
    options.map((o, i) => marks[i] + end + ' ' + o).join(gap)
  const third = (open: string, close: string, gap: string) =>
    rows.map((row, i) => (i === 2 ? open + row + close : row)).join(gap)
  const layouts = [
    rows.join(' '),
    marked('ABCD', '.', ' '),
    marked('가나다라', '.', '\n'),
    marked('1234', ')', '\n'),
    '```\n' + rows.join('\n') + '\n```',
    rows.join('<br>'),
    rows.join('\n'),
    rows.join('\n\n'),
    rows.map((row) => '- ' + row).join('\n'),
    ...[
      ['**', '**'],
      ['==', '=='],
      ['<b>', '</b>'],
      ['~~', '~~'],
    ].flatMap(([open, close]) => [third(open!, close!, ' '), third(open!, close!, '\n')]),
  ]
  const styles = [
    '%.',
    '%)',
    '[%]',
    '문제 %',
    '### %번.',
    '**Q%.**',
    '- %번.',
    '- (%)',
    '<details><summary>문제 %</summary>',
  ]
  const notes = ['', '**해설** 이유예요.', '> 해설: 이유예요.', '풀이: ①은 달라요.\n2) 다시 봐요.']
  const start = performance.now()
  let runs = 0
  for (const style of styles)
    for (const layout of layouts)
      for (const answer of answers)
        for (const explanation of notes) {
          let seed = ++runs
          function pick(values: string) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            return values[Math.floor((seed / 2 ** 32) * values.length)]!
          }
          const concept = '다음 개념은 **그대로** 남아요.  \n'
          const table = /^[|<]/.test(answer)
          const input: string[] = []
          let keys = answer
          const expected = [1, 2].map((number) => {
            const key = pick('ABCD')
            const circle = '①②③④'['ABCD'.indexOf(key)]!
            keys = keys.replace('%', circle)
            const prompt = '무엇을 고를까요?'
            const title =
              style.replace('%', String(number)).replace('</summary>', '') + ' ' + prompt
            const outer = style.startsWith('<')
            const indent = style.startsWith('-') ? (style.includes('(') ? '\t' : '    ') : ''
            const solution = table
              ? ''
              : answer.replace('%', circle).replaceAll('\n    ', '\n' + (indent || '    '))
            const note = explanation.replace(/^(?:\*\*해설\*\* |> 해설: |풀이: )/, '')
            const body = [layout, solution, explanation].filter(Boolean).join('\n')
            input.push(title + (outer ? '</summary>' : ''), body.replace(/^/gm, indent))
            if (outer) input.push('</details>')
            if (indent || outer) input.push(concept.trimEnd(), '')
            return { number, prompt, options, key, ...(note ? { note } : {}) }
          })
          if (table) input.push(keys)
          const text = input.join('\n')
          const result = splitNotes(text)
          assert.deepEqual(result.problems, [], text)
          assert.deepEqual(result.items, expected, text)
          assert.equal(
            result.source.trim().replace(/\n{3,}/g, '\n\n'),
            /^[-<]/.test(style) ? [concept.trimEnd(), concept.trimEnd()].join('\n\n') : '',
            text,
          )
        }
  const elapsed = performance.now() - start
  t.diagnostic(runs + ' seeds in ' + elapsed.toFixed(1) + ' ms')
})

test('nested toggle paragraphs stop at dedent and preserve internal emphasis', () => {
  const text =
    '- 1번. 계절은?\n    \n    ① 봄\n    ② **한**여름\n    ==③ 가을==\n    ④ 겨울\n    \n    - 정답\n        \n        ③. 선선해요. ①은 달라요.\n        \n- 개념 정리\n    기온을 살펴봐요.\n'
  assert.deepEqual(splitNotes(text), {
    items: [
      {
        number: 1,
        prompt: '계절은?',
        options: ['봄', '**한**여름', '가을', '겨울'],
        key: 'C',
        note: '선선해요. ①은 달라요.',
      },
    ],
    problems: [],
    source: '- 개념 정리\n    기온을 살펴봐요.\n',
  })
  const plain = splitNotes('1. 계절은?\n① 봄\n② 여름\n**③ 가을**\n④ 겨울')
  assert.deepEqual(plain.items, [
    { number: 1, prompt: '계절은?', options: ['봄', '여름', '가을', '겨울'] },
  ])
})

test('a malformed table stays intact and never supplies partial keys', () => {
  for (const table of [
    '| 번호 | 정답 |\r\n| --- | --- |\r\n| 1 | ③ |\r\n| 2 | 설명 |',
    '| 1 | ③ | 2 | ① | 기타 |',
    '| 번호 | 정답 |\n| --- | --- |\n| 1 | ③ |\n| 2 | X |',
    '| 1 | 2 |\n| --- | --- |\n| 3 | 1 |',
    '<table><tr><td>1</td><td>③</td></tr><tr><td>2</td><td>설명</td></tr></table>',
    '| 1 | 2 |\n| --- | --- |\n| ③ | ①, ③ |',
  ]) {
    const result = splitNotes(q(1) + '\n' + q(2) + '\n' + table)
    assert.equal(result.source, table)
    assert.deepEqual(
      result.items.map((i) => [i.key, i.options[3]]),
      [
        [undefined, '겨울'],
        [undefined, '겨울'],
      ],
    )
  }
})
test('a table conflict and ambiguous toggles are held in both parsers', () => {
  for (const tail of [
    '정답 ②\n| 번호 | 정답 |\n| --- | --- |\n| 1 | ③ |',
    '- 정답 보기\n    ①③',
    '- 정답 및 해설\n    ①, ③',
    '⑤ 없음 ⑥ 기타\n**정답** ③',
  ]) {
    for (const parse of [splitNotes, parseWorkbook]) {
      const result = parse(q(1) + '\n' + tail)
      assert.deepEqual(result.items, [], tail)
      assert.equal(result.problems[0]?.number, 1, tail)
    }
  }
})
test('nested answer text and a separate concept paragraph stay in their own blocks', () => {
  const first =
    '- 1번. 계절은?\n    ' + choices + '\n    - 정답 ①\n        봄이에요.\n        꽃이 피어요.\n'
  const concept = '\n다음은 **새 개념**이에요.\n\n'
  const result = splitNotes(first + concept + q(2))
  assert.equal(result.items[0]?.note, '봄이에요.\n꽃이 피어요.')
  assert.equal(result.items[1]?.prompt, '계절은?')
  assert.equal(result.source.trim(), concept.trim())
})
test('inline markup inside options stays literal and an embedded answer cannot override a key', () => {
  const result = splitNotes('1. 계절은?\n① 봄 **꽃** ② 여름 ③ 가을 ④ **겨울**\n정답 ③')
  assert.deepEqual(result.items[0]?.options, ['봄 **꽃**', '여름', '가을', '**겨울**'])
  const repeated = splitNotes(q(1) + '\n정답 ③. 이유예요. 정답: ④')
  assert.deepEqual(repeated.items, [])
  assert.equal(repeated.problems[0]?.number, 1)
})

test('a solution heading does not turn a numbered explanation into a key', () => {
  const note = '1. 곱해요.\n2. 나눠요.'
  for (const solution of [
    '<details><summary>해설</summary>\n' + note + '\n</details>',
    '- 풀이\n    ' + note.replace('\n', '\n    '),
  ]) {
    const result = splitNotes(q(1) + '\n' + solution)
    assert.deepEqual(result.problems, [])
    assert.equal(result.items[0]?.key, undefined)
    assert.equal(result.items[0]?.note, note)
  }
})

const four = '① 가격\n② 수량\n③ 비율\n④ 순서\n'

test('an incomplete question after an explanation is reported, not swallowed', () => {
  for (const next of ['2. 어느 쪽인가요? ① 가 ② 나', '2. 빈칸에 들어갈 말을 쓰시오. (   )']) {
    for (const reason of ['', '해설: 이유예요.\n', '1. ①은 단위가 달라요.\n']) {
      const result = splitNotes('1. 무엇을 곱하나?\n' + four + '정답 ②\n' + reason + next)
      assert.equal(result.items.length, 1)
      assert.doesNotMatch(result.items[0]!.note ?? '', /어느|빈칸/)
      assert.equal(result.problems.length, 1, reason + next)
      assert.match(result.source, /어느|빈칸/)
    }
  }
  const reasons = '1. ①은 조건을 빠뜨렸다.\n2. ③은 부호가 틀렸다.'
  assert.equal(
    splitNotes('1. 무엇을 곱하나?\n' + four + '정답 ②\n' + reasons).items[0]?.note,
    reasons,
  )
})

test('stems keep code fences, lists and passages introduced in a sentence', () => {
  const code = '```\nfor i in x:\n    print(i)\n```'
  const stem = (body: string) =>
    splitNotes('1. 결과는?\n' + body + '\n' + four + '정답 ①\n').items[0]
  assert.equal(stem(code)?.prompt, '결과는?\n' + code)
  assert.equal(stem('- 첫째 조건\n- 둘째 조건')?.prompt, '결과는?\n- 첫째 조건\n- 둘째 조건')
  for (const title of [
    '[1~2] 다음을 보고 답하시오.',
    '[1~2] 다음 글을 읽고 물음에 답하시오.',
    '※ [1~2] 다음 자료를 보고 물음에 답하세요.',
  ]) {
    const { items, source, problems } = splitNotes(
      [
        title,
        '- 상자는 3g이다.',
        '',
        '1. 무엇?',
        four + '정답 ①',
        '2. 언제?',
        four + '정답 ②',
      ].join('\n'),
    )
    assert.deepEqual(problems, [], title)
    assert.deepEqual(
      items.map((q) => q.prompt),
      ['- 상자는 3g이다.\n\n무엇?', '- 상자는 3g이다.\n\n언제?'],
    )
    assert.equal(source.trim(), '')
  }
})

test('sentence options are read whole in every mark and layout', () => {
  const sets = [
    ['묶음별로 추정한다.', '정확도가 높아진다.', '서로 달라야 좋다.', '관리가 편하다.'],
    ['정답이 없다.', '답을 모른다.', '해설을 본다.', '풀이가 길다.'],
    ['100 (원)', '200 (원)', '300 (원)', '400 (원)'],
    ['x < y', 'x > y', 'x = y', 'x | y'],
    ['ㄱ, ㄴ', 'ㄱ, ㄷ', 'ㄴ, ㄷ', 'ㄱ, ㄴ, ㄷ'],
  ]
  const marks = [
    (i: number) => '①②③④'[i] + ' ',
    (i: number) => i + 1 + ') ',
    (i: number) => 'ABCD'[i] + '. ',
    (i: number) => '가나다라'[i] + '. ',
  ]
  const prompt = '설명으로 옳지 않은 것을 고르시오.'
  for (const options of sets)
    for (const mark of marks)
      for (const gap of ['\n', '\n\n', '  ', '<br />'])
        for (const head of ['1. ', '### 1번. ', '1) ']) {
          const text = head + prompt + '\n' + options.map((o, i) => mark(i) + o).join(gap)
          const { items, problems } = splitNotes(text + '\n\n정답 ③. 까닭이 있다.')
          assert.deepEqual(problems, [], text)
          assert.deepEqual(items, [{ number: 1, prompt, options, note: '까닭이 있다.', key: 'C' }])
        }
})

const seasons = '① 봄 ② 여름 ③ 가을 ④ 겨울'

test('a line of numbered choices or numbers is not an answer table', () => {
  const plain = splitNotes(
    `1. 계절은?\n${seasons}\n2. 1+1은?\n1) 1 2) 2 3) 3 4) 4\n정답 2번\n\n# 짝수\n2 4 6 8`,
  )
  assert.deepEqual(plain.problems, [])
  assert.deepEqual(plain.items, [
    { number: 1, prompt: '계절은?', options: ['봄', '여름', '가을', '겨울'] },
    { number: 2, prompt: '1+1은?', options: ['1', '2', '3', '4'], key: 'B' },
  ])
  assert.equal(plain.source.trim(), '# 짝수\n2 4 6 8')
  for (const table of ['1③ 2①', '정답표\n1-3, 2-1', '정답 1-3 2-1', '## 교재 정답표\n\n1. C 2. A'])
    assert.deepEqual(
      splitNotes(`1. 계절은?\n${seasons}\n2. 달은?\n${seasons}\n\n${table}`).items.map(
        (q) => q.key,
      ),
      ['C', 'A'],
      table,
    )
})

test('a digit that may be the number or the value of a choice is not guessed', () => {
  const ask = (options: string, answer: string) => splitNotes(`1. x는?\n${options}\n${answer}`)
  for (const [options, answer] of [
    ['① 1 ② 3 ③ 5 ④ 7', '정답은 3이다.'],
    ['① 1 m/s ② 4 m/s ③ 2 m/s ④ 8 m/s', '정답 2 m/s'],
    ['① $4$ ② $3$ ③ $2$ ④ $1$', '정답: 4'],
  ] as const) {
    const { items, problems } = ask(options, answer)
    assert.deepEqual(items, [])
    assert.match(problems[0]!.message, /번호인지 값인지/)
  }
  for (const [options, answer, key] of [
    ['① 1 ② 3 ③ 5 ④ 7', '정답 3번', 'C'],
    ['① 1 ② 3 ③ 5 ④ 7', '정답 ③', 'C'],
    ['① 10 ② 20 ③ 30 ④ 40', '정답 3', 'C'],
    ['① 1 ② 2 ③ 3 ④ 4', '정답 3', 'C'],
    ['① 0.3 ② 3.5 ③ 31 ④ 7', '정답 3', 'C'],
  ] as const)
    assert.equal(ask(options, answer).items[0]?.key, key, options + answer)
})

test('the value of the chosen option may follow its mark', () => {
  for (const [options, answer, key] of [
    ['① 1 m/s ② 4.5 m/s ③ 9 m/s ④ 12 m/s', '정답 ② 4.5 m/s', 'B'],
    ['① 1 ② 4 ③ 9 ④ 12', '정답 ② 4', 'B'],
    ['① 1, 2 ② 1, 3 ③ 2, 3 ④ 3, 4', '정답 ③ 2, 3', 'C'],
  ] as const) {
    const { items, problems } = splitNotes(`1. 값은?\n${options}\n${answer}`)
    assert.deepEqual(problems, [], answer)
    assert.equal(items[0]?.key, key)
  }
  for (const answer of ['정답 ②, ③', '정답 2, 3', '정답 ② ③'])
    assert.deepEqual(splitNotes(`1. 계절은?\n${seasons}\n${answer}`).items, [], answer)
})

test('a paragraph after a question without an answer stays in the lecture text', () => {
  for (const options of [seasons, seasons.replaceAll(' ②', '\n\n②').replaceAll(' ③', '\n\n③')]) {
    const text = `1. 계절은?\n${options}\n\n여름에는 비가 와요.\n\n2. 달은?\n${seasons}\n\n정답 ①\n\n까닭이에요.`
    const { items, source, problems } = splitNotes(text)
    assert.deepEqual(problems, [])
    assert.deepEqual(items[0]?.options, ['봄', '여름', '가을', '겨울'])
    assert.equal(source.trim(), '여름에는 비가 와요.')
    assert.deepEqual([items[1]?.key, items[1]?.note], ['A', '까닭이에요.'])
  }
})

test('struck or highlighted conditions keep their marks', () => {
  for (const line of ['~~x>0~~ y>0', '==x>0== y>0', '**x>0** y>0', '**3g** 상자'])
    assert.equal(
      splitNotes(`1. 옳은 것은?\n${line}\n${seasons}`).items[0]?.prompt,
      '옳은 것은?\n' + line,
    )
})

test('four numbered conditions can come before four marked choices', () => {
  const { items, problems } = splitNotes(
    `1. 옳은 것을 고르시오.\n1) 낮\n2) 밤\n3) 비\n4) 눈\n${seasons}\n정답 ②`,
  )
  assert.deepEqual(problems, [])
  assert.equal(items[0]?.prompt, '옳은 것을 고르시오.\n1) 낮\n2) 밤\n3) 비\n4) 눈')
  assert.deepEqual([items[0]?.options[3], items[0]?.key], ['겨울', 'B'])
})

test('mixed notes preserve five options, answer tables and original order', () => {
  for (const labels of ['①②③④⑤', 'ⒶⒷⒸⒹⒺ', 'ABCDE', '가나다라마', '12345']) {
    const values = ['하나', '둘', '셋', '넷', '다섯']
    const row = values
      .map((v, i) => labels[i] + (/^[A가1]/.test(labels) ? ') ' : ' ') + v)
      .join(' ')
    for (const parse of [splitNotes, parseWorkbook]) {
      const result = parse(q(1) + '\n2. ①~⑤ 중 고르세요.\n' + row + '\n정답표 1.④ 2.' + labels[4])
      assert.deepEqual(result.problems, [], labels)
      assert.deepEqual(
        result.items.map((i) => i.key),
        ['D', 'E'],
      )
      assert.deepEqual(result.items[1]?.options, values)
    }
  }
})
test('ambiguous fifth keys and a sixth option are held in the source', () => {
  for (const tail of [
    '정답 E',
    '⑤ 없음 정답 D 또는 E',
    '⑤ 없음 정답 ③, 5',
    '⑤ 없음 ⑥ 기타 정답 E',
    '⑤ 없음 정답 F',
    '⑤ 없음 정답 ⑥',
  ]) {
    const text = q(1) + ' ' + tail
    const result = splitNotes(text)
    assert.deepEqual(result.items, [], tail)
    assert.equal(result.source, text)
    assert.equal(result.problems[0]?.number, 1)
  }
})

test('an extra numeric option or second Korean key cannot silently change the answer', () => {
  for (const text of [
    '7. 숫자는?\n1) 일\n2) 이\n3) 삼\n4) 사\n5) 오\n6) 육\n정답 ⑤',
    '1. 계절은?\n가. 봄 나. 여름 다. 가을 라. 겨울 마. 없음\n정답 가 또는 마',
    '1. 계절은?\n가. 봄 나. 여름 다. 가을 라. 겨울 마. 없음\n정답 마, 가',
  ]) {
    const result = splitNotes(text)
    assert.deepEqual(result.items, [], text)
    assert.equal(result.source, text)
  }
})

test('a nested ⑤. explanation follows five choices without consuming the fifth choice', () => {
  const result = splitNotes(q(1) + ' ⑤ 없음\n  ⑤. 사계절에 속하지 않아요.')
  assert.deepEqual(result.problems, [])
  assert.deepEqual(result.items[0]?.options, ['봄', '여름', '가을', '겨울', '없음'])
  assert.equal(result.items[0]?.key, 'E')
  assert.equal(result.items[0]?.note, '사계절에 속하지 않아요.')
})

test('Notion toggles contain a whole question or just its answer and explanation', () => {
  const options = '① 한 개 ② 두 개 ③ 세 개 ④ 네 개'
  const intro = '개념 글이에요.\n'
  const end = '다음 문단이에요.'
  const one = '<toggle>\n1번. 둘 더하기 둘은?\n' + options + '\n정답: ④\n</toggle>'
  const two =
    '### 1. 둘 더하기 둘은?\n' +
    options +
    '\n\n<toggle>\n정답 및 해설\n\n<b>정답 ④ 네 개</b>\n\n③ 세 개는 한 개를 빠뜨린 셈이에요.\n</toggle>'
  for (const question of [one, two]) {
    const result = splitNotes(intro + question + '\n' + end)
    assert.deepEqual(result.problems, [])
    assert.equal(result.items.length, 1)
    const item = result.items[0]!
    assert.equal(item.key, 'D')
    assert.deepEqual(item.options, ['한 개', '두 개', '세 개', '네 개'])
    assert.equal(
      item.note,
      question === one ? undefined : '네 개\n\n③ 세 개는 한 개를 빠뜨린 셈이에요.',
    )
    assert.equal(result.source, intro + '\n' + end)
  }
})
test('ordinary Notion toggles and code keep their source and predicted keys are not trusted', () => {
  const raw =
    '<toggle>\r\n생각해 보기\r\n나만의 예를 적어요.\r\n</toggle>\r\n~~~\r\n<toggle>\r\n' +
    q(1) +
    '\r\n정답 ③\r\n</toggle>\r\n~~~'
  assert.deepEqual(splitNotes(raw), { items: [], problems: [], source: raw })
  const predicted = q(2) + '\n\n<toggle>\n예상 정답 ②\n</toggle>'
  const result = splitNotes(predicted)
  assert.equal(result.items[0]?.key, undefined)
  assert.equal(result.source, predicted)
  assert.equal(result.problems[0]?.number, 2)
  const other = '<toggle>\n다른 주제\n새로운 내용이에요.\n</toggle>'
  const result2 = splitNotes(q(1) + '\n정답 ③\n\n' + other)
  assert.equal(result2.source.trim(), other)
  assert.equal(result2.items[0]?.key, 'C')
  const questions = splitNotes([q(1), '<toggle>', q(2), '정답: ④', '</toggle>'].join('\n'))
  assert.deepEqual(
    questions.items.map((i) => i.key),
    [undefined, 'D'],
  )
})

test('a dotted fifth option continues the indented list and preserves the answer below it', () => {
  const text = '1. 계절은?\n  ①. 봄\n  ②. 여름\n  ③. 가을\n  ④. 겨울\n  ⑤. 없음\n정답 ⑤'
  for (const parse of [splitNotes, parseWorkbook]) {
    const result = parse(text)
    assert.deepEqual(result.problems, [])
    assert.equal(result.items[0]?.key, 'E')
    assert.deepEqual(result.items[0]?.options, ['봄', '여름', '가을', '겨울', '없음'])
  }
  assert.equal(splitNotes(text).source, '')
})

test('a nested out-of-range ⑤. answer cannot turn four options into five', () => {
  for (const tail of [
    '<toggle>\n⑤. 오답 해설\n</toggle>',
    '  ⑤. 오답 해설',
    '<details>⑤. 정답이 아니에요.</details>',
  ]) {
    const text = q(1) + '\n' + tail
    const result = splitNotes(text)
    assert.deepEqual(result.items, [], tail)
    assert.equal(result.source, text)
    assert.match(result.problems[0]!.message, /범위/)
  }
})

test('an enclosing Notion toggle keeps its title and both tags after extraction', () => {
  const item = '1. 2+2는?\n① 1 ② 2 ③ 3 ④ 4\n정답: ④'
  for (const nl of ['\n', '\r\n']) {
    const text = ['개념 글.', '<toggle>', '확인 문제', item, '</toggle>', '다음 글.']
      .join('\n')
      .replaceAll('\n', nl)
    const result = splitNotes(text)
    assert.equal(result.items[0]?.key, 'D')
    assert.deepEqual(result.problems, [])
    assert.equal(
      result.source,
      ['개념 글.', '<toggle>', '확인 문제', '</toggle>', '다음 글.'].join(nl),
    )
  }
})

test('the SQL query lab preview counts zero as a seat and excludes NULL', () => {
  const text = readFileSync(new URL('../examples/query-lab.md', import.meta.url), 'utf8')
  const { items, source, problems } = splitNotes(text)
  assert.deepEqual(problems, [])
  assert.deepEqual(
    items.map((q) => [q.number, q.options.length, q.key]),
    [
      [1, 5, 'E'],
      [2, 4, 'B'],
    ],
  )
  assert.equal(items[0]!.options[4], '4명')
  assert.equal(items[1]!.options[1], '2명과 1명')
  for (const q of items) {
    assert.match(q.prompt, /사진 \| 0/)
    assert.match(q.prompt, /영화 \| NULL/)
    assert.doesNotMatch(q.prompt, /정답|해설/)
  }
  assert.match(source, /SELECT club, COUNT/)
  assert.doesNotMatch(source, /신청 명단|정답|해설/)
})

test('nested full-option explanation headings keep all 31 questions and their own keys', () => {
  const note = '①② 작은 수이고 ③ 하나가 모자라요. ④ 빠짐없이 세었어요.'
  const text = Array.from({ length: 31 }, (_, i) =>
    [
      '<toggle>',
      i + 1 + '번 · 색종이를 두 장씩 두 묶음 사면 모두 몇 장인가요?',
      '① 한 장',
      '② 두 장',
      '③ 세 장',
      '④ 네 장',
      '<toggle>',
      '정답 및 전체 선지 해설',
      '',
      '정답: ④',
      '',
      note,
      '</toggle>',
      '</toggle>',
    ].join('\n'),
  ).join('\n\n')
  const result = splitNotes(text)
  assert.deepEqual(result.problems, [])
  assert.equal(result.source.trim(), '')
  assert.equal(result.items.length, 31)
  for (const [i, item] of result.items.entries()) {
    assert.equal(item.number, i + 1)
    assert.equal(item.prompt, '색종이를 두 장씩 두 묶음 사면 모두 몇 장인가요?')
    assert.equal(item.key, 'D')
    assert.equal(item.options[3], '네 장')
    assert.equal(item.note, note)
  }
})

test('inline shared ranges copy only the first prompt, including clues after its question', () => {
  const first = '종이배는 몇 척일까요? 빨간 배와 파란 배가 각각 두 척 있어요.'
  for (const range of [String.raw`\[4\~5 공통\]`, '[4~6 공통]']) {
    const text = [
      '4번. ' + range + ' ' + first,
      '① 한 척 ② 두 척 ③ 세 척 ④ 네 척',
      '정답 ④',
      '해설: 따로 센 수를 합해요.',
      '5번. 4번 자료, 빨간 배의 비율은?',
      '① 절반 ② 전부 ③ 삼 분의 일 ④ 영',
      '정답 ①',
      ...(range.includes('6')
        ? ['6번. 파란 배의 색은?', '① 노랑 ② 파랑 ③ 검정 ④ 하양', '정답 ②']
        : []),
    ].join('\n')
    for (const parse of [splitNotes, parseWorkbook]) {
      const { items, problems } = parse(text)
      assert.deepEqual(problems, [])
      assert.equal(items.length, range.includes('6') ? 3 : 2)
      for (const item of items.slice(1)) {
        assert.ok(item.prompt.startsWith('4번 공통 자료와 질문\n' + first + '\n\n'))
        assert.doesNotMatch(item.prompt, /정답|해설|네 척|따로 센 수|①|절반/)
      }
      assert.ok(items[1]!.prompt.endsWith('4번 자료, 빨간 배의 비율은?'))
    }
  }
})

test('incomplete, unsafe or conflicting inline ranges stay in the original note', () => {
  for (const first of [
    '[4~6 공통] 꽃은 몇 송이인가요?',
    '[4~5 공통] 정답: C 꽃의 색은?',
    '[4~5 공통] 해설: 색을 보고 골라요.',
  ]) {
    const text =
      '4번. ' + first + '\n' + choices + '\n정답 ③\n5번. 4번 자료, 계절은?\n' + choices + '\n정답 ②'
    const result = splitNotes(text)
    assert.deepEqual(result.items, [])
    assert.equal(result.source, text)
    assert.ok(result.problems.some((p) => p.message.includes('공통')))
  }
})

test('a numbered O/X practice heading does not turn separate toggles into a multiple-choice question', () => {
  const text =
    '### 9. 연습 O/X 함정 — 8문제\n\n' +
    [...'①②③④⑤⑥⑦⑧']
      .map(
        (n, i) =>
          '<toggle heading="h4" color="gray">\n' +
          n +
          ' 공에는 모서리가 있다. → ' +
          (i % 2 ? 'O' : 'X') +
          '\n\n모양을 살펴봐요.\n</toggle>',
      )
      .join('\n\n')
  assert.deepEqual(splitNotes(text), { source: text, items: [], problems: [] })
  const result = splitNotes(text + '\n\n' + q(10) + '\n정답 ②')
  assert.deepEqual(
    result.items.map((i) => i.number),
    [10],
  )
  assert.equal(result.source.trim(), text)
})

test('a mismatched reference or new range inside a group never borrows another question', () => {
  for (const stem of ['3번 자료, 며칠인가요?', '[5~6 공통] 며칠인가요?']) {
    const text = [
      '4번. [4~5 공통] 달력은 몇 장인가요?',
      choices,
      '정답 ③',
      '5번. ' + stem,
      choices,
      '정답 ②',
    ].join('\n')
    const result = splitNotes(text)
    assert.deepEqual(result.items, [])
    assert.equal(result.source, text)
    assert.ok(result.problems.some((p) => p.message.includes('공통')))
  }
})

test('O/X in a real question or its explanation does not hide choices and answers', () => {
  for (const count of [4, 5]) {
    const text = [
      count === 4 ? '### 9. 다음 중 O/X 판별이 옳은 것은?' : '### 9. O/X 판별',
      '① 공은 둥글다 → O',
      '② 원에는 꼭짓점이 있다 → O',
      '③ 사각형은 변이 없다 → O',
      '④ 삼각형은 변이 둘이다 → O',
      ...(count === 5 ? ['⑤ 오각형은 변이 셋이다 → O'] : []),
      '정답 ①',
      ...(count === 4 ? ['해설: 공은 둥글다 → O'] : []),
    ].join('\n')
    const result = splitNotes(text)
    assert.deepEqual(result.problems, [])
    assert.equal(result.items[0]?.key, 'A')
    assert.equal(result.items[0]?.options.length, count)
    assert.equal(result.source.trim(), '')
  }
})

test('a short O/X list ends before a parenthesized question without a question mark', () => {
  const list = '### 9. 연습 O/X\n<toggle>\n① 원은 둥글다 → O\n</toggle>'
  const result = splitNotes(list + '\n\n1) 가을을 고르시오.\n' + choices + '\n정답 ③')
  assert.deepEqual(result.problems, [])
  assert.equal(result.items[0]?.key, 'C')
  assert.equal(result.source.trim(), list)
})

test('a stray shared-range marker cannot hold unrelated answered questions', () => {
  const valid = q(1) + '\n정답 ②\n\n' + q(2) + '\n정답 ③'
  for (const tail of [
    '4번. [1~2 공통] 범위가 맞나요?\n' + choices + '\n정답 ①',
    '3. [1~2 공통] 앞의 두 문제를 복습합니다.',
  ]) {
    const result = splitNotes(valid + '\n\n' + tail)
    assert.deepEqual(
      result.items.map((item) => [item.number, item.key]),
      [
        [1, 'B'],
        [2, 'C'],
      ],
    )
    assert.equal(result.source.trim(), tail)
    assert.deepEqual(
      result.problems.map((p) => p.number),
      tail.startsWith('4') ? [4] : [],
    )
  }
})

test('a later shared-range heading cannot claim an earlier question', () => {
  const tail = '1번. [1~2 공통] 어느 달인가요?\n' + choices + '\n정답 ①'
  const result = splitNotes(q(2) + '\n정답 ③\n\n' + tail)
  assert.deepEqual(
    result.items.map((item) => item.number),
    [2],
  )
  assert.equal(result.source.trim(), tail)
  assert.deepEqual(
    result.problems.map((p) => p.number),
    [1],
  )
})

test('numbered 문항 headings separate a folded exercise from the preceding rule', () => {
  const note = '삼각형의 넓이는 밑변과 높이의 곱을 반으로 나눈 값이다.'
  const result = splitNotes(
    [
      note,
      '<toggle>',
      '문항 2. 밑변과 높이가 각각 6, 3이면 넓이는?',
      '① 3',
      '② 6',
      '③ 9',
      '④ 18',
      '정답: ③',
      '</toggle>',
    ].join('\n\n'),
  )
  assert.deepEqual(result.problems, [])
  assert.equal(result.source.trim(), note)
  assert.equal(result.items[0]?.key, 'C')
  assert.equal(result.items[0]?.number, 2)
})

test('repeated inline slashes delimit options without swallowing fractions or trailing paths', () => {
  for (const line of [
    '① 3 / 4 / ② 3/5 / ③ 3/6 / ④ 3/7',
    '① 3 / 4 / ② 3/5 / ③ 3/6 / ④ 3/7 / ⑤ 3/8',
  ]) {
    const result = splitNotes('문제 5. 가장 큰 값은?\n' + line + '\n정답 ①')
    assert.deepEqual(
      result.items[0]?.options,
      ['3 / 4', '3/5', '3/6', '3/7', '3/8'].slice(0, line.includes('⑤') ? 5 : 4),
    )
  }
  const paths = splitNotes('1. 경로를 고르세요.\n① /abc/ ② /def/ ③ /ghi/ ④ /jkl/\n정답 ①')
  assert.deepEqual(paths.items[0]?.options, ['/abc/', '/def/', '/ghi/', '/jkl/'])
  const symbols = splitNotes('1. 나눗셈 표시는?\n① / ② + ③ - ④ *\n정답 ①')
  assert.equal(symbols.items[0]?.options[0], '/')
})

test('an explicit chapter-question heading owns four or five consecutive dotted choices', () => {
  const colors = ['적색', '검정', '보라', '흰색', '녹색']
  for (const count of [4, 5]) {
    const options = colors.slice(0, count)
    const text = [
      '#### 문제 2-7',
      '',
      '색을 고르세요?',
      '',
      ...options.map((color, i) => i + 1 + '. ' + color),
      count === 4 ? '정답 ④' : '정답 ⑤',
    ].join('\n')
    const result = splitNotes(text + '\n\n' + q(8) + '\n정답 ②')
    assert.deepEqual(result.problems, [])
    assert.equal(result.source.trim(), '')
    assert.deepEqual(result.items[0], {
      number: 7,
      prompt: '색을 고르세요?',
      options,
      key: count === 4 ? 'D' : 'E',
    })
    assert.equal(result.items[1]?.key, 'B')
    const duplicate = text + '\n\n' + text.replace('2-7', '3-7')
    const held = splitNotes(duplicate)
    assert.deepEqual(held.items, [])
    assert.equal(held.source, duplicate)
    assert.equal(held.problems[0]?.number, 7)
    assert.match(held.problems[0]!.message, /중복/)
  }
})

test('ordinary lists, decimals and non-consecutive dotted lines stay in the note', () => {
  const list = '1. 적색\n2. 검정\n3. 보라\n4. 흰색'
  const heading = '#### 문제 2-7\n색을 고르세요?\n'
  for (const text of [
    '#### 2-7 색의 분류\n색을 고르세요?\n' + list,
    '#### 문제 2-7\n색상 예시\n' + list,
    heading + list.replaceAll('. ', '.5 '),
    heading + list.replace('3.', '4.'),
    heading + list + '\n5. 녹색\n6. 황색',
    heading + '~~~\n' + list + '\n~~~',
  ]) {
    const result = splitNotes(text)
    assert.deepEqual(result.items, [], text)
    assert.equal(result.source, text)
  }
  const decimalOptions = splitNotes(
    '#### 문항 9\n가장 작은 값은?\n1. 1.5\n2. 1.6\n3. 1.7\n4. 1.8\n정답 ①',
  )
  assert.deepEqual(decimalOptions.items[0]?.options, ['1.5', '1.6', '1.7', '1.8'])
  const conditions = splitNotes(heading + list + '\n' + choices + '\n정답 ①')
  assert.deepEqual(conditions.items[0]?.options, ['봄', '여름', '가을', '겨울'])
  assert.ok(conditions.items[0]?.prompt.includes(list))
})

test('the chemistry note imports all six questions and keeps the solutions out of the text', () => {
  const text = readFileSync(new URL('../examples/chemistry.md', import.meta.url), 'utf8')
  const { items, source, problems } = splitNotes(text)
  assert.deepEqual(problems, [])
  assert.doesNotMatch(source, /정답|해설|①|②/)
  assert.ok(source.includes('계수'))
  const result = buildDirect({
    course: '고등학교 화학',
    chapter: '반응식과 분자 수',
    source: indexText('chemistry.md', Buffer.from(source)),
    workbook: items,
  })
  if (result.status !== 'ready') assert.fail('chemistry note must be installable')
  assert.deepEqual(
    result.lesson.questions.map((q) => q.options.find((o) => o.id === q.correctId)?.text),
    ['6개', '2', '4개', '산소 분자 1개', '4개', '2개'],
  )
})

test('animation workshop preserves four distinct tasks and grades the supplied key offline', () => {
  const text = readFileSync(new URL('../examples/animation-lab.md', import.meta.url), 'utf8')
  const { items, source, problems } = splitNotes(text)
  assert.deepEqual(problems, [])
  assert.deepEqual(
    items.map((q) => [q.number, q.options.length, q.key]),
    [
      [1, 4, 'B'],
      [2, 5, 'E'],
      [3, 4, 'C'],
      [4, 4, 'A'],
    ],
  )
  assert.doesNotMatch(source, /정답|해설|①|②/)
  const result = buildDirect({
    course: '실습',
    chapter: '촬영',
    source: indexText('연습.md', Buffer.from(source)),
    workbook: items,
  })
  if (result.status !== 'ready') assert.fail('example must be installable')
  const responses: Answers = {}
  for (const [i, q] of result.lesson.questions.entries()) {
    const optionId = q.options[[1, 4, 2, 0][i]!]!.id
    responses[q.id] = { kind: 'choice', optionId, guessed: false }
  }
  assert.equal(grade(result.lesson.questions, responses, undefined, true).counts.correct, 4)
  assert.deepEqual(
    result.lesson.questions.map((q) => q.options.find((o) => o.id === q.correctId)?.text),
    ['1.75초', '별', '관리자가 동행하면 가능하다.', 'clip(8, 5)'],
  )
})

test('a choice may mention 풀이 or 해설, and polite or numbered answer lines still give the key', () => {
  const stem = '1. 옳은 것은?\n① 가\n② 나\n③ 다\n'
  for (const last of ['④ 문제 풀이 과정을 기록한다', '④ 수학 해설 자료를 읽는다']) {
    const { items, problems } = splitNotes(stem + last + '\n정답 ②')
    assert.deepEqual(problems, [])
    assert.equal(items[0]!.options[3], last.slice(2))
    assert.equal(items[0]!.key, 'B')
    assert.equal(items[0]!.note, undefined)
  }
  const explained = splitNotes(stem + '④ 라 해설: 나가 맞다').items[0]!
  assert.deepEqual([explained.options[3], explained.note], ['라', '나가 맞다'])
  for (const answer of ['정답은 ②번입니다.', '정답은 ②입니다.', '정답은 ②예요.', '정답: B입니다']) {
    const { items, problems } = splitNotes(stem + '④ 라\n' + answer)
    assert.deepEqual(problems, [], answer)
    assert.equal(items[0]!.key, 'B', answer)
  }
  const two = stem + '④ 라\n\n2. 다른 것은?\n① 가\n② 나\n③ 다\n④ 라\n\n'
  for (const table of ['정답표\n1번 ②\n2번 ④', '## 정답\n1번: ②\n2번: ④']) {
    const { items, source, problems } = splitNotes(two + table)
    assert.deepEqual(problems, [], table)
    assert.deepEqual(
      items.map((q) => q.key),
      ['B', 'D'],
      table,
    )
    assert.doesNotMatch(source, /[②④]/, table)
  }
})
