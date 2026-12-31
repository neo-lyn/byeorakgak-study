import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  indexText,
  auditCoverage,
  citation,
  intactIndex,
  type CoverageLink,
} from '../core/sources.ts'

test('PDF ranges skip leading blanks but preserve physical page numbers, bytes and later gaps', () => {
  const text = '\f'.repeat(19) + ' \r\n\f본문\f\f마지막'
  const doc = indexText('범위.PDF', Buffer.from(text))
  assert.equal(doc.pages, 23)
  assert.equal(doc.text, text)
  assert.deepEqual(
    doc.spans.map((s) => [s.page, s.kind]),
    [
      [21, 'text'],
      [22, 'blank'],
      [23, 'text'],
    ],
  )
  assert.equal(doc.spans[0]!.start, text.indexOf('본문'))
  assert.equal(citation(doc).location, '범위.PDF · 21~23쪽')
  assert.equal(citation(indexText('한.pdf', Buffer.from('\f\f내용'))).location, '한.pdf · 3쪽')
  assert.ok(intactIndex(structuredClone(doc)))
  assert.equal(indexText('범위.txt', Buffer.from(text)).spans[0]!.kind, 'blank')
})

const input =
  '# 평균\r\n\r\n평균은 합계를 개수로 나눈 값이다.\r\n[1] 개수가 0이면 계산할 수 없다.\f가격 | 수량\n3000 | 2\f총액 = 단가 × 수량\f~~~python\nprint(2*3)\n~~~\n출력: 6\f![분포](표.png)'
const bytes = new TextEncoder().encode(input)
const book = [
  {
    id: 'mean',
    title: '평균',
    explanation: '평균은 합계를 개수로 나눈 값이다.',
    rule: '개수가 0이면 계산할 수 없다.',
  },
]

test('indexing preserves source locations, line breaks, unsupported images and original bytes', () => {
  const doc = indexText('lecture.md', bytes)
  assert.equal(doc.pages, 5)
  assert.equal(doc.text, input)
  assert.equal(doc.spans.length, 11)
  assert.equal(doc.spans[2]?.line, 4)
  assert.equal(doc.spans[2]?.kind, 'footnote')
  assert.equal(doc.spans.at(-1)?.status, 'unreadable')
  assert.equal(doc.spans[9]?.text, '출력: 6')
  for (const span of doc.spans) {
    assert.equal(doc.text.slice(span.start, span.end), span.text)
  }
  assert.equal(indexText('other.md', bytes).hash, doc.hash)
  assert.notEqual(indexText('lecture.md', new TextEncoder().encode(input + ' ')).hash, doc.hash)
})

test('a confirmed source mapping requires an exact original excerpt and stored body, never title only', () => {
  const doc = indexText(
    'lecture.txt',
    new TextEncoder().encode('평균은 합계를 개수로 나눈 값이다.\n[1] 개수가 0이면 계산할 수 없다.'),
  )
  const [definition, footnote] = doc.spans
  const link: CoverageLink = {
    spanId: definition!.id,
    quote: definition!.text,
    conceptId: 'mean',
    excerpt: book[0]!.explanation,
  }
  const partial = auditCoverage(doc, book, [link, link])
  assert.deepEqual(partial.counts, { readable: 2, linked: 1, unreadable: 0 })
  assert.deepEqual(partial.missing, [footnote!.id])
  assert.equal(partial.status, 'partial')
  for (const invalid of [
    { ...link, excerpt: '평균' },
    { ...link, quote: '추정' },
    { ...link, conceptId: 'unknown' },
    { ...link, spanId: 'unknown' },
  ]) {
    assert.equal(auditCoverage(doc, book, [invalid]).invalid.length, 1)
  }
  const both = auditCoverage(doc, book, [
    link,
    { spanId: footnote!.id, quote: footnote!.text, conceptId: 'mean', excerpt: book[0]!.rule },
  ])
  assert.equal(both.status, 'linked')
  assert.equal(both.counts.linked, 2)
  const after = auditCoverage(doc, [{ ...book[0]!, rule: '계산해요.' }], both.links)
  assert.equal(after.status, 'partial')
  assert.deepEqual(after.missing, [footnote!.id])
})

test('a blank page and an image keep coverage partial even when every readable span is linked', () => {
  const doc = indexText(
    'lecture.md',
    new TextEncoder().encode(book[0]!.rule + '\f\f![표](offline.png)'),
  )
  const audit = auditCoverage(doc, book, [
    { spanId: doc.spans[0]!.id, quote: book[0]!.rule, conceptId: 'mean', excerpt: book[0]!.rule },
  ])
  assert.equal(audit.status, 'partial')
  assert.deepEqual(audit.counts, { readable: 1, linked: 1, unreadable: 2 })
  assert.deepEqual(
    audit.unreadable.map((s) => s.page),
    [2, 3],
  )
})

test('unsupported formats, malformed UTF-8, binary inputs and over-limit files never silently truncate', () => {
  for (const [file, data] of [
    ['scan.png', bytes],
    ['bad.txt', new Uint8Array([0xc3, 0x28])],
    ['bin.txt', new Uint8Array([97, 0, 98])],
    ['large.md', new TextEncoder().encode('한'.repeat(40001))],
    ['huge.txt', new Uint8Array(5242881)],
    ['blank.txt', new TextEncoder().encode('   ')],
  ] as const)
    assert.throws(() => indexText(file, data), /지원|UTF-8|텍스트|나누어/)
})
