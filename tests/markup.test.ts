import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMarkup, parseInline } from '../core/markup.ts'
import { parseRoute, address } from '../apps/web/route.ts'

test('parenthesized ranges are literal but paths and URLs keep only their caption', () => {
  for (const text of ['[보기](가)~(라)', '[조건](1)', '[식](x+y)'])
    assert.deepEqual(parseInline(text), [{ type: 'text', text }])
  for (const target of ['https://example.org/a(b)', 'notes/개념', '../표.md', '표.pdf', '#section'])
    assert.deepEqual(parseInline('[자료](' + target + ')'), [{ type: 'text', text: '자료' }])
})

test('hashes use whole, valid path segments', () => {
  for (const hash of [
    '#/',
    '#/import',
    '#/book/averages',
    '#/book/a/b',
    '#/exam/123',
    '#/result/123',
  ]) {
    assert.equal(address(parseRoute(hash)), hash)
  }
  assert.deepEqual(parseRoute('#/book/책/가'), { type: 'book', lesson: '책', concept: '가' })
  for (const hash of [
    '',
    '#',
    '#/foo',
    '#/book/',
    '#/book/a/',
    '#/exam/a/b',
    '#/book/%xx',
    '#/result/%2F',
    '#/import?x',
    '#/book/..',
    '#/book/a#b',
    '#/book/%00',
  ]) {
    assert.deepEqual(parseRoute(hash), { type: 'library' })
  }
})

test('notes keep single line breaks, formatting, quotes, one nested list and table cells', () => {
  const blocks = parseMarkup(
    '# 하나\n첫 줄\n둘째 **줄**\n\n1. 하나\n   - 둘\n2. 셋\n> 인용\n| 과목 | 점수 |\n| --- | ---: |\n| 수학 | 80 |\n```ts\n**코드**\n```',
  )
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['heading', 'paragraph', 'list', 'quote', 'table', 'code'],
  )
  assert.deepEqual(blocks[1], {
    type: 'paragraph',
    children: [
      { type: 'text', text: '첫 줄\n둘째 ' },
      { type: 'strong', children: [{ type: 'text', text: '줄' }] },
    ],
  })
  const list = blocks[2]
  assert.ok(list?.type === 'list' && list.ordered && list.items.length === 2)
  assert.equal(list.items[0]?.nested?.ordered, false)
  const table = blocks[4]
  assert.ok(table?.type === 'table' && table.rows.length === 2)
  assert.deepEqual(blocks[5], { type: 'code', text: '**코드**' })
})

test('math only consumes balanced delimiters, never currency or another line', () => {
  for (const text of [
    '$5에서 $6',
    '$x$2',
    '$a\nb$',
    '$ a $',
    '\\(x',
    '**한쪽',
    '`한쪽',
    '*한쪽',
    '$$미완성',
    '[링크](미완성',
  ])
    assert.deepEqual(parseInline(text), [{ type: 'text', text }])
  assert.deepEqual(
    parseInline('$a+b$와 \\(x\\)').map((x) => x.type),
    ['math', 'text', 'math'],
  )
  assert.deepEqual(parseMarkup('$$x$$\n\\[\ny + z\n\\]'), [
    { type: 'math', text: 'x' },
    { type: 'math', text: 'y + z' },
  ])
  assert.deepEqual(
    parseInline('*기울임* `강조`').map((x) => x.type),
    ['em', 'text', 'code'],
  )
  assert.deepEqual(parseInline('[표](https://example.org/a(b)) ![그림](file:///x)'), [
    { type: 'text', text: '표 그림: 그림' },
  ])
  assert.deepEqual(parseMarkup('```js\n# 미완성'), [
    { type: 'paragraph', children: [{ type: 'text', text: '```js\n# 미완성' }] },
  ])
})

test('random punctuation cannot lose Korean, Latin or numeric data', () => {
  let seed = 1024
  const alphabet = 'ㄱ가나한글abc0123 #*>\n\n\\$|`_-+:!'
  function collect(value: unknown): string {
    if (Array.isArray(value)) return value.map(collect).join('')
    if (!value || typeof value !== 'object') return ''
    return Object.entries(value)
      .map(([key, item]) => (key === 'text' ? String(item) : collect(item)))
      .join('')
  }
  const content = (text: string) => text.replace(/[^ㄱ가나한글abc0-9]/g, '')
  for (let i = 0; i < 2000; i++) {
    let text = ''
    for (let j = 0; j < i % 160; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      text += alphabet[seed % alphabet.length]
    }
    assert.equal(content(collect(parseMarkup(text))), content(text), text)
  }
})

test('explicit math can have padded TeX and dollar runs stay literal', () => {
  assert.deepEqual(parseInline('\\( x + y \\)'), [{ type: 'math', text: ' x + y ' }])
  assert.deepEqual(parseInline('$a$$'), [{ type: 'text', text: '$a$$' }])
})

test('Notion inline formatting is inert and escapes stay literal', () => {
  assert.deepEqual(parseMarkup('\\[참고\\] 기호'), [
    { type: 'paragraph', children: [{ type: 'text', text: '[참고] 기호' }] },
  ])
  const [table] = parseMarkup('| 기호 | 코드 |\n| --- | --- |\n| $|x|$ | `a | b` |')
  assert.ok(table?.type === 'table')
  assert.deepEqual(table.rows[1], [
    [{ type: 'math', text: '|x|' }],
    [{ type: 'code', text: 'a | b' }],
  ])
  assert.deepEqual(parseInline('x < y<br />a <- 3\\~\\_\\[\\<\\|<br><unknown>'), [
    { type: 'text', text: 'x < y' },
    { type: 'break' },
    { type: 'text', text: 'a <- 3~_[<|' },
    { type: 'break' },
    { type: 'text', text: '<unknown>' },
  ])
  assert.deepEqual(
    parseInline('<b>가</b><strong>나</strong><i>다</i><em>라</em><code>a | b</code>').map(
      (n) => n.type,
    ),
    ['strong', 'strong', 'em', 'em', 'code'],
  )
  assert.deepEqual(
    parseMarkup(
      '<table-of-contents />\n![빗방울](file:///secret)\n<empty-block/>\n<image src="x">우산</image>',
    ),
    [
      { type: 'paragraph', children: [{ type: 'text', text: '그림: 빗방울' }] },
      { type: 'paragraph', children: [{ type: 'text', text: '그림: 우산' }] },
    ],
  )
})

test('details contain safe nested blocks, callouts and math in both kinds of table', () => {
  const [outer] = parseMarkup(
    '<details><summary>값 $x$</summary>\n<aside>💡\n더하기</aside>\n<callout color="red">힌트</callout>\n<details><summary>표</summary><table class="x"><tr><th>열</th></tr>\n<tr><td><code>x</code><br>$x$</td></tr></table></details></details>',
  )
  assert.ok(outer?.type === 'details')
  assert.equal(outer.summary[1]?.type, 'math')
  assert.deepEqual(outer.blocks.slice(0, 2), [
    { type: 'quote', children: [{ type: 'text', text: '💡\n더하기' }] },
    { type: 'quote', children: [{ type: 'text', text: '힌트' }] },
  ])
  const inner = outer.blocks[2]
  assert.ok(inner?.type === 'details')
  const table = inner.blocks[0]
  assert.ok(table?.type === 'table')
  assert.deepEqual(
    table.rows[1]?.[0]?.map((n) => n.type),
    ['code', 'break', 'math'],
  )
  const [md] = parseMarkup('| 열 | 값 |\n| --- | --- |\n| a\\|b | $x$<br>끝 |')
  assert.ok(md?.type === 'table')
  assert.deepEqual(md.rows[1], [
    [{ type: 'text', text: 'a|b' }],
    [{ type: 'math', text: 'x' }, { type: 'break' }, { type: 'text', text: '끝' }],
  ])
})

test('deep or broken tags remain visible and fences are opaque', () => {
  assert.deepEqual(parseMarkup('`<aside>코드</aside>`'), [
    { type: 'paragraph', children: [{ type: 'code', text: '<aside>코드</aside>' }] },
  ])
  assert.deepEqual(parseInline('<br-other>'), [{ type: 'text', text: '<br-other>' }])
  const open = '<details><summary>열기</summary>'
  const result = JSON.stringify(parseMarkup(open.repeat(4) + '내용' + '</details>'.repeat(4)))
  assert.equal(result.match(/"type":"details"/g)?.length, 3)
  assert.ok(result.includes('내용'))
  assert.deepEqual(parseMarkup('```\n<aside>내용</aside>\n```'), [
    { type: 'code', text: '<aside>내용</aside>' },
  ])
  assert.match(
    JSON.stringify(parseMarkup('<table>손상된 표</table>\n<details>닫지 않음')),
    /손상된 표.*닫지 않음/,
  )
})

test('Notion toggles share details blocks and never expose link or picture targets', () => {
  const [outer] = parseMarkup(
    '<toggle heading="h4" color="gray">\r\n  제목\r\n\r\n본문 [설명](https://example.invalid/x)\n<toggle>\n<b>강조</b>\n<image src="https://example.invalid/photo">도표</image>\n</toggle>\n</toggle>',
  )
  assert.deepEqual(outer, {
    type: 'details',
    summary: [{ type: 'text', text: '제목' }],
    blocks: [
      { type: 'paragraph', children: [{ type: 'text', text: '본문 설명' }] },
      {
        type: 'details',
        summary: [{ type: 'strong', children: [{ type: 'text', text: '강조' }] }],
        blocks: [{ type: 'paragraph', children: [{ type: 'text', text: '그림: 도표' }] }],
      },
    ],
  })
})

test('toggle text survives malformed markup, code examples and the nesting limit', () => {
  const sample = '<toggle>\n제목\n내용\n</toggle>'
  assert.deepEqual(parseMarkup('```html\n' + sample + '\n```'), [{ type: 'code', text: sample }])
  for (const text of [
    '<toggle>\n제목\n내용',
    '<toggle>\n제목\n내용\n</toggle x>',
    '<toggle>\n</toggle>',
  ]) {
    assert.deepEqual(parseMarkup(text), [{ type: 'paragraph', children: [{ type: 'text', text }] }])
  }
  assert.deepEqual(parseMarkup('<toggle>\n<b>제목만</b>\n</toggle>'), [
    {
      type: 'paragraph',
      children: [
        { type: 'text', text: '<toggle>\n' },
        { type: 'strong', children: [{ type: 'text', text: '제목만' }] },
        { type: 'text', text: '\n</toggle>' },
      ],
    },
  ])
  assert.deepEqual(parseMarkup('<toggle>\n<b>제목</b>\n\n내용'), [
    {
      type: 'paragraph',
      children: [
        { type: 'text', text: '<toggle>\n' },
        { type: 'strong', children: [{ type: 'text', text: '제목' }] },
      ],
    },
    { type: 'paragraph', children: [{ type: 'text', text: '내용' }] },
  ])
  const [outer] = parseMarkup(
    '<toggle>\n제목\n```\n</toggle>\n```\n<details><summary>안쪽</summary>끝</details>\n</toggle>',
  )
  assert.ok(outer?.type === 'details')
  assert.deepEqual(outer.blocks[0], { type: 'code', text: '</toggle>' })
  assert.equal(outer.blocks[1]?.type, 'details')
  const deep = JSON.stringify(
    parseMarkup('<toggle>\n제목\n'.repeat(2000) + '끝' + '\n</toggle>'.repeat(2000)),
  )
  assert.equal(deep.match(/"type":"details"/g)?.length, 3)
  assert.ok(deep.includes('끝'))
})

test('unclosed and deep toggles keep captions and following Markdown without link targets', () => {
  const tail = [
    '[참고](https://example.invalid/secret)',
    '<image src="https://example.invalid/photo">도표</image>',
    '',
    '## 다음 절',
    '![파일](file:///C:/secret.png)',
    '<image src="https://example.invalid/alone" />',
    '',
    '| 번호 |',
    '| --- |',
    '| 1 |',
    '$$x+1$$',
  ].join('\n')
  for (const depth of [1, 4]) {
    const source =
      '<toggle>\n열기\n'.repeat(depth) + tail + (depth === 4 ? '\n</toggle>'.repeat(4) : '')
    let blocks = parseMarkup(source)
    for (let i = 1; i < depth; i++) {
      const outer = blocks[0]
      assert.ok(outer?.type === 'details')
      blocks = outer.blocks
    }
    const encoded = JSON.stringify(blocks)
    assert.doesNotMatch(encoded, /example\.invalid|file:|secret|src=/)
    assert.match(encoded, /참고.*그림: 도표/)
    assert.match(encoded, /그림: 파일/)
    assert.deepEqual(
      blocks.slice(1, 5).map((b) => b.type),
      ['heading', 'paragraph', 'table', 'math'],
    )
    assert.deepEqual(blocks[1], {
      type: 'heading',
      level: 2,
      children: [{ type: 'text', text: '다음 절' }],
    })
  }
})
