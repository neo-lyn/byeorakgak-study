import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outline, assign, estimate } from '../core/outline.ts'
import { buildChapter } from '../core/chapter.ts'
import { matchesEvidence } from '../core/book.ts'
import { indexText } from '../core/sources.ts'
import { sample, fixtureModel } from './import-fixture.ts'
import { StudyStore } from '../adapters/study-store.ts'
import type { StudyModel } from '../core/model.ts'

test('a lossless outline keeps code, tables and headings with their text and page provenance', () => {
  const text =
    '\uFEFF# 단원\r\n## 기준\r\n첫 번째 조건입니다.\r\n~~~js\n## not a title\n~~~\n\n## 예외\n|제목|값|\n|---|---|\n|가|2|\n\f자료 없음\n![](x)'
  const ranges = outline(text)
  assert.equal(ranges.length, 3)
  assert.equal(ranges.map((r) => r.text).join(''), text)
  assert.equal(ranges[0]?.title, '기준')
  assert.match(ranges[1]!.location, /1쪽 8/)
  assert.equal(ranges[2]?.location, '2쪽 1–2줄')
  assert.match(ranges[2]!.issue!, /이미지/)
  assert.equal(estimate(ranges, []), 14)
})
test('large prose breaks at complete lines while oversize tables and code remain intact and visible', () => {
  const text = '긴 문장입니다.\n'.repeat(800)
  const ranges = outline(text)
  assert.ok(ranges.length > 2)
  assert.ok(ranges.every((s) => Buffer.byteLength(s.text) <= 6000 && !s.issue))
  assert.equal(ranges.map((r) => r.text).join(''), text)
  for (const group of ['~~~\n' + text + '~~~', '|표|값|\n'.repeat(800)]) {
    const list = outline('## 서두\n개요\n## 자료\n' + group)
    assert.ok(list.some((r) => r.text.includes(group) && r.issue))
  }
})
test('association is conservative and explicit choices override lexical hints', () => {
  const list = outline('## 산술평균\n총점을 인원수로 나눈다.\n## 휴관일\n예약자는 반납한다.')
  assert.equal(assign(list, { prompt: '휴관일 규정의 예약자는?' }), 2)
  assert.equal(assign(list, { prompt: '어느 것이 옳나요?' }), undefined)
  assert.equal(assign(list, { prompt: '어느 것이 옳나요?', section: 1 }), 1)
  assert.equal(assign(list, { prompt: '어느 것이 옳나요?', section: 9 }), undefined)
  assert.equal(estimate(list, [{ prompt: '명시', section: 1 }]), 13)
})
test('two sections use their own source positions and original question order even when workbook order differs', async () => {
  const first = '## 첫 번째 설명\n' + sample.source.text
  const second = '## 두 번째 설명\n' + sample.source.text
  const text = first + '\n' + second
  const source = indexText('강의.md', Buffer.from(text))
  const input = {
    ...sample,
    source,
    workbook: [
      { ...sample.workbook[0]!, number: 17, section: 2 },
      { ...sample.workbook[0]!, number: 39, section: 1 },
    ],
  }
  const fake = fixtureModel()
  let n = 0
  const model: StudyModel = {
    name: 'test',
    async generate(req) {
      const response = await fake.generate(req)
      if (req.stage === 'generate')
        return {
          ...(response as object),
          prompt: ++n + '조 학생 다섯 명의 평균은 8점입니다. 총점은?',
        }
      return response
    },
  }
  const result = await buildChapter(input, model)
  if (result.status !== 'ready') assert.fail(JSON.stringify(result))
  const lesson = result.lesson
  assert.deepEqual(
    lesson.questions.map((q) => [q.number, q.conceptId]),
    [
      [17, 'c2'],
      [39, 'c1'],
    ],
  )
  assert.equal(lesson.sections.map((s) => s.source.quote).join(''), text)
  assert.match(lesson.sections[1]!.source.location, /1쪽 4/)
  assert.ok(matchesEvidence(lesson))
  const store = new StudyStore(':memory:')
  try {
    store.install(lesson)
    assert.equal(store.coverage(lesson.id)!.counts.linked, source.spans.length)
    assert.equal(store.book(lesson.id).length, 2)
  } finally {
    store.close()
  }
  const swapped = structuredClone(lesson)
  swapped.evidence!.links[0]!.conceptId = 'c2'
  assert.equal(matchesEvidence(swapped), false)
  lesson.questions[0]!.conceptId = 'c1'
  assert.equal(matchesEvidence(lesson), false)
})

test('dense lecture notes keep one short excerpt per source line without repeating the full section thousands of times', async () => {
  const source = indexText('rows.txt', Buffer.from(sample.source.text + '\n' + '값\n'.repeat(1350)))
  const result = await buildChapter({ ...sample, source }, fixtureModel())
  if (result.status !== 'ready') assert.fail()
  assert.ok(Buffer.byteLength(JSON.stringify(result.lesson)) < 750000)
  assert.ok(matchesEvidence(result.lesson))
  const first = result.lesson.evidence!.links[0]!
  first.excerpt = first.quote.slice(0, 3)
  assert.equal(matchesEvidence(result.lesson), false)
})
test('one heading without a body cannot consume model requests outside a zero count', async () => {
  const source = indexText('empty.md', Buffer.from('## 제목만 있음'))
  assert.equal(estimate(outline(source.text), []), 0)
  const result = await buildChapter(
    { ...sample, source, workbook: [] },
    {
      name: 'never',
      async generate() {
        throw Error('unexpected call')
      },
    },
  )
  assert.equal(result.status, 'held')
})

test('separate closed code fences stay independent but headings inside a fence do not split it', () => {
  const block = '~~~\n' + 'x'.repeat(3100) + '\n~~~'
  for (const separator of ['\n\n', '\f']) {
    const parts = outline(block + separator + block)
    assert.equal(parts.length, 2)
    assert.ok(parts.every((p) => !p.issue))
  }
})

test('a transfer with superficial edits cannot come from an earlier section', async () => {
  const text = '## 오전\n' + sample.source.text + '\n## 오후\n' + sample.source.text
  const fake = fixtureModel()
  let n = 0
  const result = await buildChapter(
    {
      ...sample,
      source: indexText('수업.md', Buffer.from(text)),
      workbook: [1, 2].map((section) => ({ ...sample.workbook[0]!, number: section, section })),
    },
    {
      name: fake.name,
      async generate(req) {
        const output = await fake.generate(req)
        if (req.stage !== 'generate') return output
        return {
          ...(output as object),
          prompt:
            ++n === 1
              ? '다섯 명의 평균은 8점입니다. 총점은?'
              : '다섯 명의 평균은 8점입니다.  총점은 ？',
        }
      },
    },
  )
  if (result.status !== 'held') assert.fail('cross-section duplicate was accepted')
  assert.deepEqual(result.issues, [{ section: 2, code: 'duplicate' }])
})
