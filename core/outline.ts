import { parseInline, type Inline } from './markup.ts'

type SpanKind = 'heading' | 'footnote' | 'text' | 'blank' | 'image' | 'code' | 'table'
export interface Span {
  id: string
  page: number
  line: number
  start: number
  end: number
  text: string
  kind: SpanKind
  status: 'readable' | 'unreadable'
}
function kindOf(line: string, inCode: boolean): SpanKind {
  if (inCode) return 'code'
  if (/!\[[^\]]*\]|<img\b/i.test(line)) return 'image'
  if (/^\s*#{1,6}\s/.test(line)) return 'heading'
  if (/^\s*\[\^?\d+\]/.test(line)) return 'footnote'
  if (line.includes('|')) return 'table'
  return 'text'
}

export function scan(text: string, hash: string, flow = false) {
  const spans: Span[] = []
  const pages = text.split('\f')
  let offset = 0
  let fence: string | undefined
  for (const [i, body] of pages.entries()) {
    const page = i + 1
    function record(start: number, line: number, value: string, kind: SpanKind) {
      const status = kind === 'blank' || kind === 'image' ? 'unreadable' : 'readable'
      spans.push({
        id: hash + ':' + page + ':' + line,
        page,
        line,
        start,
        end: start + value.length,
        text: value,
        kind,
        status,
      })
    }
    if (!body.trim() && (!flow || spans.length)) record(offset, 1, body, 'blank')
    let line = 0
    for (const match of body.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/g)) {
      line++
      const value = match[0].replace(/[\r\n]+$/, '')
      if (!value.trim()) continue
      const delimiter = value.trimStart().match(/^(?:\x60{3,}|~{3,})/)?.[0]
      record(offset + match.index, line, value, kindOf(value, Boolean(fence || delimiter)))
      if (!fence && delimiter) fence = delimiter
      else if (fence && delimiter?.startsWith(fence) && value.trim() === delimiter)
        fence = undefined
    }
    offset += body.length + 1
  }
  return spans
}

export const maxSectionBytes = 6000
export const maxSections = 30
export interface Part {
  ordinal: number
  start: number
  end: number
  title: string
  location: string
  text: string
  issue?: string
}
const encoder = new TextEncoder()
export function sectionsOf({ name, text }: { name: string; text: string }) {
  return outline(text, /\.pdf$/i.test(name))
}

// 저장된 제목은 교재 검증과 문항 배정에 쓰이므로 표시할 때만 노션 표식을 걷어 낸다.
export function sectionLabel(title: string, original: string) {
  if (!/^<(?:toggle|details|aside|callout)(?=[\s/>])/i.test(title)) return title
  const text = original.trimStart()
  const wrapper = /^<(toggle|details|aside|callout)(?=[\s/>])[^<>]*>\s*/i.exec(text)
  const fallback = '제목 없는 개념'
  if (!wrapper || !text.startsWith(title)) return fallback
  const body = text.slice(wrapper[0].length)
  const caption =
    wrapper[1]!.toLowerCase() === 'details'
      ? /^<summary\b[^<>]*>([^\r\n]*?)<\/summary>/i.exec(body)?.[1]
      : /^[^\r\n]+/.exec(body)?.[0]
  if (!caption || caption.length > maxSectionBytes) return fallback
  function plain(nodes: Inline[]): string {
    return nodes
      .map((node) =>
        node.type === 'break' ? ' ' : 'text' in node ? node.text : plain(node.children),
      )
      .join('')
  }
  const label = plain(parseInline(caption)).trim()
  if (!label || /<\/?[a-z]|(?:[a-z][\w+.-]*:\/\/|mailto:|www\.)/i.test(label)) return fallback
  return [...label].slice(0, 48).join('')
}

export function outline(text: string, flow = false): Part[] {
  if (!text.trim()) return []
  const spans = scan(text, '', flow)
  const parts: Part[] = []
  let first = 0
  let bytes = 0
  let body = false
  const start = (i: number) => (i === 0 ? 0 : (spans[i]?.start ?? text.length))
  function finish(end: number) {
    const group = spans.slice(first, end)
    const a = group[0]!
    const b = group.at(-1)!
    const value = text.slice(start(first), start(end))
    const size = encoder.encode(value).length
    const heading = flow
      ? group.find((s) => s.kind === 'heading')
      : group.findLast((s) => s.kind === 'heading')
    const title = (
      heading?.text.trim().replace(/^#{1,6}\s+/, '') ||
      a.text.trim() ||
      '빈 쪽'
    ).slice(0, 48)
    const location =
      a.page !== b.page
        ? a.page + '쪽 ' + a.line + '줄–' + b.page + '쪽 ' + b.line + '줄'
        : a.page + '쪽 ' + a.line + (a.line === b.line ? '' : '–' + b.line) + '줄'
    const issue = group.some((s) => s.kind === 'blank')
      ? '빈 쪽을 확인하세요.'
      : group.some((s) => s.kind === 'image')
        ? '이미지를 글로 보완해 주세요.'
        : size > maxSectionBytes
          ? (size - maxSectionBytes).toLocaleString('ko-KR') +
            '바이트를 줄여 주세요. 긴 문단은 줄을 나눠도 돼요.'
          : !body
            ? '제목 아래에 설명이 필요해요.'
            : ''
    parts.push({
      ordinal: parts.length + 1,
      start: start(first),
      end: start(end),
      title,
      location,
      text: value,
      ...(issue ? { issue } : {}),
    })
    first = end
    bytes = 0
    body = false
  }
  for (let i = 0; i < spans.length; ) {
    const line = spans[i]!
    let next = i + 1
    if (flow) {
      if (i > first && line.page !== spans[i - 1]!.page) {
        let end = next
        while (
          end < spans.length &&
          spans[end]!.page === line.page &&
          spans[end]!.kind !== 'heading'
        )
          end++
        if (bytes + encoder.encode(text.slice(start(i), start(end))).length > 4200) finish(i)
      }
    } else if (line.kind === 'code') {
      const marker = line.text.trimStart().match(/^(?:\x60{3,}|~{3,})/)?.[0]
      while (next < spans.length && spans[next]!.kind === 'code') {
        const current = spans[next++]!.text.trim()
        if (marker && current.startsWith(marker) && [...current].every((c) => c === marker[0]))
          break
      }
    } else if (line.kind === 'table') {
      while (
        next < spans.length &&
        spans[next]!.kind === line.kind &&
        spans[next]!.page === line.page &&
        spans[next]!.line === spans[next - 1]!.line + 1
      )
        next++
    }
    const blockBytes = encoder.encode(text.slice(start(i), start(next))).length
    if (
      i > first &&
      ((!flow && line.page !== spans[i - 1]!.page) ||
        (body && (line.kind === 'heading' || bytes + blockBytes > maxSectionBytes)))
    )
      finish(i)
    bytes += blockBytes
    body ||= line.kind !== 'heading'
    i = next
  }
  if (first < spans.length) finish(spans.length)
  return parts
}

type Item = { prompt: string; section?: number }
export function assign(parts: Part[], item: Item) {
  if (item.section !== undefined)
    return parts.some((p) => p.ordinal === item.section) ? item.section : undefined
  if (parts.length === 1) return 1
  const words = new Set(item.prompt.normalize().match(/[가-힣a-zA-Z]{2,}/gu) ?? [])
  const candidates = parts.filter((part) => {
    const value = part.text.normalize()
    return (
      [...words].some((word) => word.length > 1 && value.includes(word)) ||
      (part.title.length >= 2 && item.prompt.includes(part.title))
    )
  })
  return candidates.length === 1 ? candidates[0]!.ordinal : undefined
}
export function estimate(parts: Part[], items: Item[]) {
  const assignments = items.map((q) => assign(parts, q))
  return parts.reduce((total, p) => {
    const n = assignments.filter((v) => v === p.ordinal).length
    return total + (p.issue ? 0 : n ? 4 + 2 * n : 7)
  }, 0)
}
