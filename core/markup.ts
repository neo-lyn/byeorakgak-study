export type Inline =
  | { type: 'break' }
  | { type: 'text' | 'code' | 'math'; text: string }
  | { type: 'strong' | 'em'; children: Inline[] }

interface ListBlock {
  type: 'list'
  ordered: boolean
  start: number
  items: { children: Inline[]; nested?: ListBlock }[]
}
export type Block =
  | { type: 'details'; summary: Inline[]; blocks: Block[] }
  | { type: 'paragraph' | 'quote'; children: Inline[] }
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'math' | 'code'; text: string }
  | { type: 'table'; rows: Inline[][][] }
  | ListBlock

function linkEnd(text: string, at: number) {
  let depth = 1
  for (let i = at; i < text.length; i++) {
    const c = text[i]
    if (c === '\n') break
    if (c === '(') depth++
    if (c === ')' && --depth === 0) return i
  }
  return -1
}

export function parseInline(text: string, depth = 0): Inline[] {
  const result: Inline[] = []
  let plain = ''
  function flush() {
    if (plain) result.push({ type: 'text', text: plain })
    plain = ''
  }
  for (let i = 0; i < text.length; ) {
    const c = text[i]!
    if (c === '\\' && /[!"#$%&'*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(text[i + 1] ?? '')) {
      plain += text[i + 1]
      i += 2
      continue
    }
    if (c === '<') {
      const tag = /^<(br|code|b|strong|em|i|image)(?=[\s/>])[^>]*>/i.exec(text.slice(i))
      if (tag) {
        const name = tag[1]!.toLowerCase()
        const start = i + tag[0].length
        if (name === 'br') {
          flush()
          result.push({ type: 'break' })
          i = start
          continue
        }
        const close = '</' + tag[1] + '>'
        const end = tag[0].endsWith('/>') ? -1 : text.indexOf(close, start)
        if (name === 'image' && (end < 0 || depth >= 6)) {
          plain += '그림'
          i = start
          continue
        }
        if (end >= 0 && depth < 6) {
          const body = text.slice(start, end)
          if (name === 'image') plain += '그림: ' + body.trim()
          else {
            flush()
            if (name === 'code') result.push({ type: 'code', text: body })
            else
              result.push({
                type: name === 'b' || name === 'strong' ? 'strong' : 'em',
                children: parseInline(body, depth + 1),
              })
          }
          i = end + close.length
          continue
        }
      }
    }
    if (c === '[' || text.startsWith('![', i)) {
      const start = i + (c === '!' ? 2 : 1)
      const end = text.indexOf(']', start)
      if (end >= start && text[end + 1] === '(' && !/[\n[]/.test(text.slice(start, end))) {
        const close = linkEnd(text, end + 2)
        const target = text.slice(end + 2, close).trim()
        if (
          close !== -1 &&
          /^(?:[a-z][\w+.-]*:|#\S|[^\s]*[\\/]|[^\s]+\.[a-z][\w-]*\b)/i.test(target)
        ) {
          plain += (c === '!' ? '그림: ' : '') + text.slice(start, end)
          i = close + 1
          continue
        }
      }
    }
    if (c === '*' || c === '`' || c === '$' || text.startsWith('\\(', i)) {
      let width = 1
      if (c !== '\\') while (text[i + width] === c) width++
      if (width > (c === '*' ? 2 : 1)) {
        plain += text.slice(i, i + width)
        i += width
        continue
      }
      const open = c === '\\' ? '\\(' : text.slice(i, i + width)
      const close = c === '\\' ? '\\)' : open
      const start = i + open.length
      const end = text.indexOf(close, start)
      const padded = /\s/.test(text[start] ?? '') || /\s/.test(text[end - 1] ?? '')
      const next = text[end + close.length] ?? ''
      const valid =
        c === '$'
          ? !padded && !/[\d$]/.test(next)
          : c === '*'
            ? !padded && next !== '*' && depth < 2
            : c !== '`' || next !== '`'
      if (valid && end > start && !/[\r\n]/.test(text.slice(start, end))) {
        flush()
        const body = text.slice(start, end)
        if (c === '*')
          result.push({
            type: width === 2 ? 'strong' : 'em',
            children: parseInline(body, depth + 1),
          })
        else result.push({ type: c === '`' ? 'code' : 'math', text: body })
        i = end + close.length
        continue
      }
      plain += open
      i = start
      continue
    }
    plain += c
    i++
  }
  flush()
  return result
}

const listMarker = /^([ \t]*)([-+*]|(\d{1,9})\.)[ \t]+(\S.*)$/
function cells(line: string) {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return []
  const body = trimmed.replace(/^\|/, '').replace(/(?<!\\)\|$/, '')
  const parts: string[] = []
  let start = 0
  for (const token of body.matchAll(/`[^`]*`|<code>.*?<\/code>|\$[^$]*\$|(?<!\\)\|/gi)) {
    if (token[0] !== '|') continue
    parts.push(body.slice(start, token.index).trim())
    start = token.index + 1
  }
  parts.push(body.slice(start).trim())
  return parts
}

function markdown(text: string): Block[] {
  const lines = text.split(/\r?\n/)
  const blocks: Block[] = []
  let i = 0
  let paragraph: string[] = []
  function flush() {
    if (paragraph.length)
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) })
    paragraph = []
  }
  function list(first: RegExpExecArray, nested = false): ListBlock {
    const indent = first[1]!.length
    const ordered = !!first[3]
    const items: ListBlock['items'] = []
    while (i < lines.length) {
      const match = listMarker.exec(lines[i]!)
      if (!match || match[1]!.length < indent) break
      if (match[1]!.length > indent) {
        const parent = items.at(-1)
        if (nested || !parent || parent.nested) break
        parent.nested = list(match, true)
      } else {
        if (!!match[3] !== ordered) break
        items.push({ children: parseInline(match[4]!) })
        i++
      }
    }
    return { type: 'list', ordered, start: Number(first[3] ?? 1), items }
  }
  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()
    const heading = /^(#{1,4})[ \t]+(\S.*)$/.exec(line)
    const marker = listMarker.exec(line)
    const fence = /^```[\w.+-]*$/.test(trimmed)
    const delimiter = trimmed.startsWith('$$')
      ? '$$'
      : trimmed.startsWith('\\[') && (!trimmed.includes('\\]') || trimmed.endsWith('\\]'))
        ? '\\]'
        : ''
    if (!trimmed) {
      flush()
      i++
    } else if (fence || delimiter) {
      flush()
      const start = i
      if (fence) {
        i++
        while (i < lines.length && lines[i]!.trim() !== '```') i++
      } else {
        while (
          i < lines.length &&
          !(lines[i]!.trimEnd().endsWith(delimiter) && (i > start || trimmed.length >= 4))
        )
          i++
      }
      if (i === lines.length) {
        blocks.push({
          type: 'paragraph',
          children:
            delimiter === '\\]'
              ? parseInline(lines.slice(start).join('\n'))
              : [{ type: 'text', text: lines.slice(start).join('\n') }],
        })
        break
      }
      const raw = lines.slice(start, i + 1).join('\n')
      const body = fence ? lines.slice(start + 1, i).join('\n') : raw.trim().slice(2, -2).trim()
      if (!fence && (!body || body.includes(delimiter)))
        blocks.push({ type: 'paragraph', children: [{ type: 'text', text: raw }] })
      else blocks.push({ type: fence ? 'code' : 'math', text: body })
      i++
    } else if (heading) {
      flush()
      blocks.push({
        type: 'heading',
        level: heading[1]!.length,
        children: parseInline(heading[2]!),
      })
      i++
    } else if (marker) {
      flush()
      blocks.push(list(marker))
    } else if (/^> ?\S/.test(line)) {
      flush()
      const quote: string[] = []
      while (i < lines.length && lines[i]!.startsWith('>'))
        quote.push(lines[i++]!.replace(/^> ?/, ''))
      blocks.push({ type: 'quote', children: parseInline(quote.join('\n')) })
    } else {
      const header = cells(line)
      const separator = header.length ? cells(lines[i + 1] ?? '') : []
      if (
        header.length &&
        header.length === separator.length &&
        separator.every((s) => /^:?-+:?$/.test(s))
      ) {
        flush()
        const rows = [header.map((cell) => parseInline(cell))]
        i += 2
        while (i < lines.length) {
          const row = cells(lines[i]!)
          if (row.length !== header.length) break
          rows.push(row.map((cell) => parseInline(cell)))
          i++
        }
        blocks.push({ type: 'table', rows })
      } else {
        paragraph.push(line)
        i++
      }
    }
  }
  flush()
  return blocks
}

// An incomplete or unfamiliar table stays visible as text.
function htmlTable(body: string): Block | undefined {
  const rows: Inline[][][] = []
  let row: Inline[][] | undefined
  let cell = ''
  let offset = 0
  for (const match of body.matchAll(/<\/?(tr|th|td|thead|tbody|tfoot)\b[^>]*>/gi)) {
    const before = body.slice(offset, match.index)
    const tag = match[1]!.toLowerCase()
    const end = match[0][1] === '/'
    if (cell) {
      if (!end || tag !== cell || !row) return undefined
      row.push(parseInline(before.trim()))
      cell = ''
    } else if (before.trim()) return undefined
    else if (tag === 'tr') {
      if (end) {
        if (!row?.length) return undefined
        rows.push(row)
        row = undefined
      } else {
        if (row) return undefined
        row = []
      }
    } else if (tag === 'td' || tag === 'th') {
      if (end || !row) return undefined
      cell = tag
    }
    offset = match.index + match[0].length
  }
  if (rows.length && !row && !cell && !body.slice(offset).trim()) return { type: 'table', rows }
  return undefined
}

export function parseMarkup(text: string, depth = 0): Block[] {
  const blocks: Block[] = []
  const tags =
    /(?<!\\)<(\/?)(details|toggle|aside|callout|table|table-of-contents|empty-block|image)(?=[\s/>])[^<>]*>/gi
  let offset = 0
  let fence = false
  const stack: { name: string; start: number; body: number }[] = []
  function emit(block: Block | undefined, start: number, end: number) {
    for (const item of markdown(text.slice(offset, start))) blocks.push(item)
    if (block) blocks.push(block)
    offset = end
  }
  let position = 0
  for (const line of text.split('\n')) {
    const base = position
    position += line.length + 1
    if (/^```[\w.+-]*$/.test(line.trim())) {
      fence = !fence
      continue
    }
    if (fence) continue
    const visible = line.replace(/`[^`]*`|<code>.*?<\/code>/gi, (code) => ' '.repeat(code.length))
    for (const match of visible.matchAll(tags)) {
      const name = match[2]!.toLowerCase()
      const start = base + match.index
      const end = start + match[0].length
      if (name === 'empty-block' || name === 'table-of-contents') {
        if (!stack.length) emit(undefined, start, end)
        continue
      }
      if (!match[1]) {
        if (!match[0].endsWith('/>')) stack.push({ name, start, body: end })
        continue
      }
      if (stack.at(-1)?.name !== name || !/^<\/[^\s>]+\s*>$/.test(match[0])) continue
      const open = stack.pop()!
      if (stack.length) continue
      const body = text.slice(open.body, start).trim()
      if (name === 'details' || name === 'toggle') {
        const summary =
          name === 'toggle'
            ? /^([^\r\n]+)\r?\n/.exec(body)
            : /^<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(body)
        if (depth < 3 && summary)
          emit(
            {
              type: 'details',
              summary: parseInline(summary[1]!.trim()),
              blocks: parseMarkup(body.slice(summary[0].length), depth + 1),
            },
            open.start,
            end,
          )
      } else if (name === 'table') {
        const table = htmlTable(body)
        if (table) emit(table, open.start, end)
      } else if (name === 'image')
        emit(
          { type: 'paragraph', children: [{ type: 'text', text: '그림: ' + body }] },
          open.start,
          end,
        )
      else emit({ type: 'quote', children: parseInline(body) }, open.start, end)
    }
  }
  // 미완성·과도하게 중첩된 블록도 마크다운으로 읽어 링크와 그림의 주소를 숨긴다.
  for (const item of markdown(text.slice(offset))) blocks.push(item)
  return blocks
}
