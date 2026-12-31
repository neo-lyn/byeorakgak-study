import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sectionLabel, sectionsOf, outline } from '../core/outline.ts'
import { indexText } from '../core/sources.ts'
import { buildDirect } from '../core/direct.ts'
import { buildChapter } from '../core/chapter.ts'
import { matchesEvidence } from '../core/book.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { sample, fixtureModel } from './import-fixture.ts'

test('only PDFs pack whole pages, keep line references and honor headings', () => {
  const text = '\f첫 줄\n둘째\f셋째\f넷째\n다섯째\n# 다음\n내용\f끝'
  const parts = sectionsOf({ name: '강의.PDF', text })
  assert.deepEqual(
    parts.map((p) => [p.title, p.location, p.issue]),
    [
      ['첫 줄', '2쪽 1줄–4쪽 2줄', undefined],
      ['다음', '4쪽 3줄–5쪽 1줄', undefined],
    ],
  )
  assert.equal(parts.map((p) => p.text).join(''), text)
  for (const name of ['강의.md', '강의.pdf.txt'])
    assert.deepEqual(sectionsOf({ name, text }), outline(text))
  assert.equal(
    sectionsOf({ name: 'a.pdf', text: '# 큰 제목\n## 작은 제목\n본문' })[0]!.title,
    '큰 제목',
  )
  assert.equal(sectionsOf({ name: 'a.pdf', text: '\f본문\f\f끝' })[0]!.issue, '빈 쪽을 확인하세요.')
})

test('PDF packing uses UTF-8 bytes and splits long pages only on line boundaries', () => {
  const text = [
    '가'.repeat(600),
    '나'.repeat(700),
    '다'.repeat(500),
    '라'.repeat(1600),
    '글|표\n'.repeat(950),
  ].join('\f')
  const parts = sectionsOf({ name: '교재.pdf', text })
  assert.deepEqual(
    parts.slice(0, 3).map((p) => p.location),
    ['1쪽 1줄–2쪽 1줄', '3쪽 1줄', '4쪽 1줄'],
  )
  assert.equal(parts.map((p) => p.text).join(''), text)
  assert.ok(
    parts.every(
      (p) => !p.issue && Buffer.byteLength(p.text) <= 6000 && p.text === text.slice(p.start, p.end),
    ),
  )
  assert.ok(parts.slice(3).every((p) => p.text.startsWith('글|표')))
})

test('packed pages survive evidence checks and cannot hide an overlapping draft page', async () => {
  const store = new StudyStore(':memory:')
  try {
    const ids: string[] = []
    for (const text of ['\f' + sample.source.text + '\f별도 자료', sample.source.text]) {
      const source = indexText('교재.pdf', Buffer.from(text))
      const result = await buildChapter({ ...sample, source }, fixtureModel())
      if (result.status !== 'ready') assert.fail(JSON.stringify(result))
      assert.ok(matchesEvidence(result.lesson))
      assert.equal(result.lesson.sections.length, 1)
      for (const q of [...result.lesson.questions, result.lesson.sections[0]!.followUp!])
        q.prompt += ids.length
      result.lesson.evidence!.originals.forEach((q) => (q.prompt += ids.length))
      store.install(result.lesson)
      ids.push(result.lesson.id)
    }
    store.start(ids[0]!)
    assert.throws(() => store.book(ids[1]!), /풀이/)
  } finally {
    store.close()
  }
})

test('Notion labels are display-only for imported and previously stored direct lessons', (t) => {
  const note =
    '<toggle heading="h4" color="gray">\r\n<b>평균</b>과 [총점](https://example.invalid/a)\r\n\r\n원본\r\n</toggle>\r\n'
  const text = note + '# 두 번째\n본문'
  const source = indexText('합성.md', Buffer.from(text))
  const [part, next] = sectionsOf(source)
  assert.ok(part && next)
  assert.equal(part.title, '<toggle heading="h4" color="gray">')
  assert.equal(sectionLabel(part.title, part.text), '평균과 총점')
  assert.deepEqual(
    [part.ordinal, part.start, part.end, part.text, part.location, next.ordinal, next.start],
    [1, 0, note.length, note, '1쪽 1–5줄', 2, note.length],
  )
  const result = buildDirect({ ...sample, source, workbook: [] })
  assert.equal(result.status, 'ready')
  const { lesson } = result
  assert.equal(lesson.sections[0]?.title, part.title)
  assert.ok(matchesEvidence(lesson))
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(lesson)
  const read = store.book(lesson.id)[0]!
  assert.equal(read.title, '평균과 총점')
  assert.equal(read.source.quote, note)
  assert.equal(read.explanation, note)
  assert.equal(store.library()[0]?.sections[0]?.title, read.title)
  store.install(lesson)
})

test('display labels ignore empty wrappers and addresses without rewriting code or quotes', () => {
  const label = (text: string) => sectionLabel(outline(text)[0]!.title, text)
  assert.equal(label('<toggle>\n\n</toggle>'), '제목 없는 개념')
  assert.equal(
    label('<toggle>\nhttps://example.invalid/private\n\n본문\n</toggle>'),
    '제목 없는 개념',
  )
  assert.equal(label('<details><summary>요점</summary>\n본문\n</details>'), '요점')
  assert.equal(
    label('<toggle>\n' + '가'.repeat(47) + '🌱끝\n본문\n</toggle>'),
    '가'.repeat(47) + '🌱',
  )
  assert.equal(label('```html\n<toggle>\n코드\n</toggle>\n```'), '```html')
  assert.equal(label('> <toggle>\n인용\n</toggle>'), '> <toggle>')
  assert.equal(sectionLabel('모델이 붙인 제목', '<toggle>\n원문\n</toggle>'), '모델이 붙인 제목')
})
