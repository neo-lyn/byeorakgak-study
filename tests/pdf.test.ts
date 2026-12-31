import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractPdf } from '../adapters/pdf.ts'
import { StudyError } from '../core/study-error.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { serve } from '../apps/local/server.ts'

const helvetica = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
const korean = `<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium
/Encoding /UniKS-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0
/BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >>
/FontDescriptor << /Type /FontDescriptor /FontName /HYSMyeongJo-Medium /Flags 6
/FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> >>] >>`

function pdf(pages: string[], font = helvetica, encrypted = false) {
  const kids = pages.map((_, i) => 4 + i * 2 + ' 0 R').join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + kids + '] >>',
    font,
  ]
  for (const page of pages) {
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
      '<< /Length ' + page.length + ' >>\nstream\n' + page + '\nendstream',
    )
  }
  if (encrypted)
    objects.push(
      '<< /Filter /Standard /V 1 /R 2 /P -4 /O <' +
        '00'.repeat(32) +
        '> /U <' +
        '00'.repeat(32) +
        '> >>',
    )
  let data = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  for (const [i, object] of objects.entries()) {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n ')
    data += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }
  const start = data.length
  const extra = encrypted ? '/Encrypt ' + objects.length + ' 0 R /ID [<0102><0102>]' : ''
  return Buffer.from(
    data +
      'xref\n0 ' +
      offsets.length +
      '\n' +
      offsets.join('\n') +
      '\ntrailer\n<< /Size ' +
      offsets.length +
      ' /Root 1 0 R ' +
      extra +
      ' >>\nstartxref\n' +
      start +
      '\n%%EOF\n',
    'ascii',
  )
}

function at(x: number, y: number, s: string) {
  return 'BT /F1 12 Tf ' + x + ' ' + y + ' Td (' + s + ') Tj ET\n'
}
const three = pdf([
  at(50, 680, 'Next') + at(90, 696, 'world') + at(50, 696, 'Hello') + at(50, 590, 'End'),
  '',
  at(50, 500, 'Last'),
])

test('physical positions order words, lines and distant blocks without losing blank pages', async () => {
  assert.deepEqual(await extractPdf(three), { pages: ['Hello world\nNext\n\nEnd', '', 'Last'] })
})
test('consistent wide gutters keep the two columns in reading order', async () => {
  const page =
    at(45, 700, 'Left') + at(350, 700, 'Right') + at(45, 684, 'One') + at(350, 684, 'Two')
  assert.equal((await extractPdf(pdf([page]))).pages[0], 'Left\nOne\n\nRight\nTwo')
})
test('predefined Korean CID fonts decode with the local packed CMaps', async () => {
  const page = 'BT /F1 12 Tf 50 650 Td <D55CAE00> Tj ET'
  assert.deepEqual(await extractPdf(pdf([page], korean)), { pages: ['한글'] })
})
test('limits, password, corruption and image-only documents return specific study errors', async () => {
  for (const [bytes, reason] of [
    [new Uint8Array(30 * 1024 * 1024 + 1), /30/],
    [pdf(Array(301).fill('')), /300/],
    [pdf([''], helvetica, true), /암호|비밀번호/],
    [Buffer.from('not a pdf'), /손상/],
    [pdf(['', '']), /OCR.*붙여/],
  ] as const)
    await assert.rejects(
      extractPdf(bytes),
      (e) => e instanceof StudyError && reason.test(e.message),
    )
})
test('aborting before or during extraction stops the worker', async () => {
  await assert.rejects(extractPdf(three, AbortSignal.abort()), { name: 'AbortError' })
  const cancel = new AbortController()
  const pending = extractPdf(three, cancel.signal)
  cancel.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})
test('the PDF endpoint checks the local client, permits one raw upload and releases the slot', async () => {
  const store = new StudyStore(':memory:')
  const app = await serve(store, 0)
  try {
    const post = (headers: Record<string, string> = {}, path = '/api/pdf') =>
      fetch(app.url + path, {
        method: 'POST',
        headers: {
          origin: app.url,
          'x-study-client': 'local',
          'content-type': 'application/pdf',
          ...headers,
        },
        body: three,
      })
    assert.equal((await post({ origin: 'https://example.invalid' })).status, 403)
    assert.equal((await post({ 'x-study-client': '' })).status, 403)
    assert.equal((await post({ 'content-type': 'application/json' })).status, 415)
    assert.equal((await post({}, '/api/import')).status, 415)
    const responses = await Promise.all([post(), post()])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
    assert.match((await responses.find((r) => r.status === 409)!.json()).error, /PDF/)
    assert.deepEqual((await responses.find((r) => r.ok)!.json()).pages, [
      'Hello world\nNext\n\nEnd',
      '',
      'Last',
    ])
    assert.equal((await post()).status, 200)
  } finally {
    await app.close()
    store.close()
  }
})

test('a stalled extraction times out at 60 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = extractPdf(three)
  t.mock.timers.tick(60000)
  await assert.rejects(pending, (e) => e instanceof StudyError && /60초/.test(e.message))
})
test('offset baselines in adjacent columns still read down each column', async () => {
  const page =
    at(45, 700, 'Left') + at(350, 695, 'Right') + at(45, 684, 'One') + at(350, 679, 'Two')
  assert.equal((await extractPdf(pdf([page]))).pages[0], 'Left\nOne\n\nRight\nTwo')
})

test('a wide title above two columns does not break the reading order', async () => {
  const page =
    at(40, 750, 'This title is long enough to span the gap at the center of the page') +
    at(45, 700, 'Left') +
    at(350, 700, 'Right') +
    at(45, 684, 'One') +
    at(350, 684, 'Two')
  assert.ok((await extractPdf(pdf([page]))).pages[0]!.endsWith('Left\nOne\n\nRight\nTwo'))
})
