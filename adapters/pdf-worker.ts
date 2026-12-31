import { parentPort, workerData } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { getDocument, PasswordException, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

interface Run {
  x: number
  y: number
  height: number
  width: number
  text: string
}

function lines(runs: Run[]) {
  const rows: Run[][] = []
  for (const run of runs.sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    const first = row?.[0]
    if (row && first && run.y - first.y <= Math.max(1, Math.min(first.height, run.height) * 0.3))
      row.push(run)
    else rows.push([run])
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x)
  return rows
}

function block(rows: Run[][]) {
  let previous: Run | undefined
  const output: string[] = []
  for (const row of rows) {
    const first = row[0]!
    if (previous && first.y - previous.y > 2 * Math.max(first.height, previous.height))
      output.push('')
    let line = ''
    let right = first.x
    for (const run of row) {
      if (run.x - right > run.height * 0.16 && !/\s$/.test(line) && !/^\s/.test(run.text))
        line += ' '
      line += run.text
      right = Math.max(right, run.x + run.width)
    }
    output.push(line.trim())
    previous = first
  }
  return output.join('\n')
}

function layout(runs: Run[], width: number) {
  // A vertical strip of whitespace also separates columns with staggered baselines.
  let right = 0
  let gap = width * 0.1
  let split = 0
  for (const run of runs.sort((a, b) => a.x - b.x)) {
    if (run.width > width * 0.5) continue
    if (right > 0 && run.x - right > gap && run.x > width * 0.3 && right < width * 0.7) {
      gap = run.x - right
      split = run.x
    }
    right = Math.max(right, run.x + run.width)
  }
  if (split) {
    const leftRows = lines(runs.filter((run) => run.x < split))
    const rightRows = lines(runs.filter((run) => run.x >= split))
    if (
      leftRows.length >= 2 &&
      rightRows.length >= 2 &&
      leftRows[0]![0]!.y <= rightRows.at(-1)![0]!.y &&
      rightRows[0]![0]!.y <= leftRows.at(-1)![0]!.y
    )
      return block(leftRows) + '\n\n' + block(rightRows)
  }
  return block(lines(runs))
}

async function pageText(page: PDFPageProxy) {
  const viewport = page.getViewport({ scale: 1 })
  const { items } = await page.getTextContent()
  const runs: Run[] = []
  for (const item of items) {
    if (!('str' in item)) continue
    // oxlint-disable-next-line no-control-regex -- 제어 문자를 걸러냅니다.
    const text = item.str.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    if (!text.trim()) continue
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
    runs.push({ text, x: x!, y: y!, width: item.width, height: item.height || 1 })
  }
  return layout(runs, viewport.width)
}

async function extract(data: Uint8Array) {
  const root = fileURLToPath(new URL('.', import.meta.resolve('pdfjs-dist/package.json')))
  const options = {
    data,
    isEvalSupported: false,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    stopAtErrors: true,
    verbosity: 0,
    cMapPacked: true,
    cMapUrl: root + 'cmaps/',
    standardFontDataUrl: root + 'standard_fonts/',
  }
  const task = getDocument(options)
  try {
    const doc = await task.promise
    if (doc.numPages > 300) return { error: 'PDF를 300쪽 이하로 나눠 주세요.' }
    const pages: string[] = []
    let bytes = 0
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const text = await pageText(page)
      page.cleanup()
      bytes += Buffer.byteLength(text)
      if (bytes > 30 * 1024 * 1024) return { error: '추출한 글이 너무 많아요. PDF를 나눠 주세요.' }
      pages.push(text)
    }
    if (!pages.some((s) => s.trim()))
      return {
        error: 'PDF에서 글자를 찾지 못했어요. OCR로 글자를 인식하거나 원문을 붙여 넣어 주세요.',
      }
    return { pages }
  } finally {
    await task.destroy()
  }
}

try {
  parentPort!.postMessage(await extract(workerData))
} catch (error) {
  parentPort!.postMessage({
    error:
      error instanceof PasswordException
        ? '암호가 걸린 PDF예요. 암호를 해제한 뒤 다시 넣어 주세요.'
        : 'PDF가 손상됐거나 형식이 올바르지 않아요. 파일을 확인해 주세요.',
  })
}
