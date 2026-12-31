import { scan, type Span } from './outline.ts'
import { StudyError } from './study-error.ts'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

export interface SourceIndex {
  name: string
  hash: string
  text: string
  pages: number
  spans: Span[]
}
export interface CoverageLink {
  spanId: string
  quote: string
  conceptId: string
  excerpt: string
}

/** UTF-16 offsets index the preserved string. The digest identifies the original file bytes. */
export function indexText(name: string, bytes: Uint8Array): SourceIndex {
  if (!/\.(txt|md|markdown|pdf)$/i.test(name))
    throw new StudyError('TXT, Markdown, PDF 파일만 지원해요.')
  if (bytes.byteLength > 5 * 1024 * 1024) throw new StudyError('5 MiB 이하로 나누어 주세요.')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new StudyError('UTF-8 인코딩을 확인하세요.')
  }
  // oxlint-disable-next-line no-control-regex -- 제어 문자를 걸러냅니다.
  if (!text.trim() || /[\x00-\x08\x0b\x0e-\x1f]/.test(text))
    throw new StudyError('읽을 수 있는 텍스트를 넣어 주세요.')
  if ([...text].length > 40000) throw new StudyError('4만 자 이하로 나누어 주세요.')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const spans = scan(text, hash, /\.pdf$/i.test(name))
  return { name, hash, text, pages: text.split('\f').length, spans }
}

export function intactIndex(source: SourceIndex) {
  try {
    return isDeepStrictEqual(source, indexText(source.name, Buffer.from(source.text)))
  } catch (error) {
    if (error instanceof StudyError) return false
    throw error
  }
}
export function citation(source: SourceIndex) {
  const first = source.spans[0]!.page
  return {
    location:
      source.name + ' · ' + first + (first === source.pages ? '' : '~' + source.pages) + '쪽',
    quote: source.text,
  }
}

interface StoredBlock {
  id: string
  title: string
  rule: string
  explanation: string
}

/** A link establishes traceability only. Accuracy and meaning still require a separate check. */
export function auditCoverage(
  doc: SourceIndex,
  sections: StoredBlock[],
  candidates: CoverageLink[],
) {
  const blocks = new Map(sections.map((section) => [section.id, section]))
  const lines = new Map(
    sections.map((section) => [section.id, new Set(section.rule.split(/[\r\n\f]/))]),
  )
  const spans = new Map(doc.spans.map((span) => [span.id, span]))
  const accepted = new Map<string, CoverageLink>()
  const linked = new Set<string>()
  const invalid: CoverageLink[] = []
  for (const link of candidates) {
    const span = spans.get(link.spanId)
    const block = blocks.get(link.conceptId)
    if (
      !span ||
      span.status !== 'readable' ||
      link.quote !== span.text ||
      !block ||
      !link.excerpt.trim() ||
      (link.excerpt !== block.rule &&
        link.excerpt !== block.explanation &&
        !(link.excerpt === span.text && lines.get(block.id)?.has(span.text)))
    ) {
      invalid.push(link)
      continue
    }
    linked.add(span.id)
    accepted.set(JSON.stringify([span.id, block.id, link.excerpt]), link)
  }
  const unreadable = doc.spans.filter((s) => s.status === 'unreadable')
  const missing = doc.spans
    .filter((s) => s.status === 'readable' && !linked.has(s.id))
    .map((s) => s.id)
  return {
    status: missing.length || unreadable.length || invalid.length ? 'partial' : 'linked',
    counts: {
      readable: spans.size - unreadable.length,
      linked: linked.size,
      unreadable: unreadable.length,
    },
    links: [...accepted.values()],
    invalid,
    missing,
    unreadable,
  }
}
