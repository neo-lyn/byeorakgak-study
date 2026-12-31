import { revealsAnswer } from './assessment.ts'
import { choiceLabels as keys, supportedCount } from './choices.ts'
import { parseMarkup } from './markup.ts'
import type { Original } from './build.ts'

export const maxDirectQuestions = 100
export const maxAIQuestions = 30

export interface Notes {
  source: string
  items: Original[]
  problems: { line: number; number?: number; message: string }[]
}

const circles = '①②③④⑤'
function choice(label: string) {
  const token = label.replace(/[\s().]/g, '').toUpperCase()
  if (token.length === 1)
    for (const alphabet of [circles, 'ⒶⒷⒸⒹⒺ', '12345', 'ABCDE', '가나다라마']) {
      const index = alphabet.indexOf(token)
      if (index >= 0) return index
    }
  return -1
}

// Keep offsets aligned with the original even for escaped Markdown punctuation.
function markers(text: string) {
  return text
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\\(?=[~_[\]<>|])/g, ' ')
}

const question =
  /^(?:(?:문[제항]?|Q)\s*(\d+)(?:\s*[.)])?|\(\s*(\d+)\s*\)|\[\s*(\d+)\s*\]|(\d+)\s*(번\.?(?:\s*·(?=\s))?|\.(?!\d)|\)))/i
const option =
  /[①-⑳](?:\.(?=\s|$))?|[ⓐ-ⓩⒶ-Ⓩ]|(?<!\S)(?:[A-F가나다라마바][ \t]*[.)]|\([ \t]*[A-F][ \t]*\))/gi
const numeric = /(?<!\S)[1-9][ \t]*\)/g
const label =
  /^answer\s*:\s*|(?:^|\s)(?:(?:교재\s*)?(?:\[\s*정답\s*\]|정답은?|답)(?=\s|:|[①-⑳ⓐ-ⓩⒶ-ⓏA-Z\d]|$)|(\[\s*(?:해설|풀이)\s*\]|(?:해설|풀이)(?=:|\s|$)))\s*:?\s*/i
const predictedAnswer = /예상\s*정답/
const solutionTitle =
  /^(?:정답(?:\s*(?:보기|확인|(?:및|과|\/)\s*(?:전체\s*선지\s*)?해설))?|답|해설|풀이)$/
const pair = /(?<!\d)\(?(\d+)번?(?:\s*[.):-]\s*|\s+|(?=[①-⑳ⓐ-ⓩⒶ-Ⓩ]))([①-⑳ⓐ-ⓩⒶ-ⓏA-Z가나다라마\d])/gi
const range =
  /^(?:※\s*(?:다음을 보고\s*)?)?\[?\s*(\d+)\s*[~∼]\s*(\d+)\s*\]?(?:번)?(?:\s*공통\s*지문|(?:에|\s.*[을를이가]\s.*)?\s*답하(?:시오|세요|라)[.]?)?$/
const inlineRange = /^\s*\[\s*(\d+)\s*[~∼]\s*(\d+)\s*(?:번\s*)?공통(?:\s*지문)?\s*\]/
const fourth = /[④ⓓⒹ]|(?:^|\s)(?:[D라][.)]|\(D\)|4\))/i
const questionLike = /[?？]|_{2,}|\(\s*\)|쓰시오|적으세요|구하시오|빈칸|단답|주관식/
const asks = /[?？]|고르|구하|선택|옳은|알맞은/
const bare = /^[①-⑤]\./
const lineOption = /^(?:[①-⑳ⓐ-ⓩⒶ-Ⓩ]|[A-F가나다라마바][.)]|\([A-F]\)|[1-9]\))/

type Line = ReturnType<typeof linesOf>[number]

// A grid is one unit. A single non-answer cell keeps the entire grid in the source.
function gridKeys(rows: string[][]): [string, string][] {
  const [top = [], bottom = []] = rows
  if (top.length === 2 && top[0] === '번호' && top[1] === '정답') rows = rows.slice(1)
  else if (rows.length === 2 && top.length === bottom.length) {
    const labeled = top[0] === '번호' && bottom[0] === '정답'
    if (labeled || top.every((c) => /^\d+$/.test(c))) {
      if (!labeled && bottom.every((c) => /^\d+$/.test(c))) return []
      rows = top.map((n, i) => [n, bottom[i]!]).slice(labeled ? 1 : 0)
    }
  }
  const result: [string, string][] = []
  for (const row of rows) {
    for (let i = 0; i < row.length; i += 2) {
      const n = row[i]!
      const key = row[i + 1] ?? ''
      if (!n && !key) continue
      if (!/^\d+$/.test(n) || key.length !== 1 || choice(key) < 0) return []
      result.push([n, key])
    }
  }
  return result
}

function markTables(lines: Line[]) {
  let above: Line | undefined
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i]!
    const previous = above
    if (first.value) above = first
    if (first.fenced) continue
    const title = first.value
    const body = title.replace(/^(?:정답표|\[정답\]|정답)\s*:?\s*/, '')
    const pairs = /^\(?\d/.test(body) ? [...body.matchAll(pair)] : []
    // Without a title only circled answers count. "1) 1 2) 2" may be the choices of a question.
    const titled =
      title !== body || previous?.table?.length || /정답표?\]?\s*:?$/.test(previous?.value ?? '')
    if (
      pairs.length &&
      (titled || pairs.every((m) => /[①-⑳ⓐ-ⓩⒶ-Ⓩ]/.test(m[2]!))) &&
      !body.replace(pair, '').replace(/[,\s]/g, '')
    ) {
      first.used = true
      first.table = pairs.map((m) => [m[1]!, m[2]!])
      continue
    }
    const html = /^<table\b/i.test(title)
    if (!html && !/^\|.*\|$/.test(title)) continue
    let end = i
    if (html) {
      while (end < lines.length && !/<\/table>$/i.test(lines[end]!.value)) end++
      if (end === lines.length) continue
    } else while (/^\|.*\|$/.test(lines[end + 1]?.value ?? '')) end++
    const group = lines.slice(i, end + 1)
    const values = group.map((l) => l.value)
    let rows: string[][] = []
    if (html) {
      const blocks = parseMarkup(values.join('\n'))
      const grid = blocks[0]
      if (blocks.length === 1 && grid?.type === 'table')
        rows = grid.rows.map((row) =>
          row.map((cell) =>
            !cell.length ? '' : cell.length === 1 && cell[0]?.type === 'text' ? cell[0].text : '?',
          ),
        )
    } else {
      const cells = (s: string) =>
        s
          .slice(1, -1)
          .trim()
          .split(/\s*\|\s*/)
      rows = values.map(cells)
      if (rows[1]?.every((c) => /^:?-+:?$/.test(c))) rows.splice(1, 1)
    }
    first.table = gridKeys(rows)
    for (const line of group) line.used = !!first.table.length
    i = end
  }
  let next: Line | undefined
  for (const line of lines.toReversed()) {
    if (!line.raw.trim()) continue
    if (!line.fenced && next?.table?.length && /^(?:정답표|\[정답\]|정답:?)$/.test(line.value))
      line.used = true
    next = line
  }
}

// Only marks around a number or a label go away. Struck or bold words are part of the text.
const emphasis = /(\*\*|__|==|~~)(.{1,1000}?)\1(?=\s|:|$)|<b>(.{1,1000}?)<\/b>(?=\s|:|$)/gi
function unwrap(full: string, _mark: string, md: string, html: string, index: number) {
  const inner = md ?? html
  const content = markers(inner).trimStart()
  return /^(?:[①-⑳ⓐ-ⓩⒶ-Ⓩ]|\[?\s*(?:정답|답|해설|풀이))/.test(content) ||
    (!index &&
      (question.test(content) ||
        range.test(content) ||
        /^(?:교재\s|answer\s*(?::|$)|[A-F가나다라마바]\s*[.)]|\([A-F]\))/i.test(content)))
    ? inner
    : full
}

function linesOf(text: string) {
  const lines = []
  let depth = 0
  let fence = ''
  let line = 0
  for (const physical of text.match(/[^\r\n]*(?:\r\n?|\n|$)/g) ?? []) {
    if (!physical) continue
    line++
    const content = physical.replace(/[\r\n]+$/, '')
    const delimiter = content.trim().match(/^(?:`{3,}|~{3,})/)?.[0]
    const fenced = !!(fence || delimiter)
    if (!fence && delimiter) fence = delimiter
    else if (fence && content.trim() === fence) fence = ''
    const parts = fenced
      ? [content]
      : content.split(/(<\/?(?:details|toggle|summary)\b[^>]*>|<br\s*\/?>)/i)
    for (const [j, part] of parts.entries()) {
      const tag = j % 2 === 1
      const original = part + (j === parts.length - 1 ? physical.slice(content.length) : '')
      if (!original) continue
      const closing = tag && /^<\/(?:details|toggle)\b/i.test(part)
      if (tag && /^<(?:details|toggle)\b/i.test(part)) depth++
      const raw = tag ? '' : part
      const indent = raw.length - raw.trimStart().length
      const prefix = /^(?:>\s*)*([-+*]\s+)?(?:>\s*)*(#{1,6}\s+)?/.exec(raw.trim())!
      const display = fenced ? raw : raw.trim().slice(prefix[0].length).replace(emphasis, unwrap)
      const normalized = markers(display)
      const value = normalized.trim()
      const start = fenced ? null : value.match(question)
      const offset = normalized.length - normalized.trimStart().length
      const stem = start ? display.slice(offset + start[0].length).trimStart() : ''
      lines.push({
        line,
        original,
        raw,
        display,
        value,
        stem,
        depth,
        indent,
        level: fenced ? 0 : (prefix[2]?.trim().length ?? 0),
        bullet: !fenced && !!prefix[1],
        decoration: prefix[1] ?? prefix[2] ?? '',
        fenced,
        closing,
        start,
        passage: fenced || value.length > 300 ? null : value.match(range),
        table: undefined as [string, string][] | undefined,
        used: false,
      })
      if (closing) depth = Math.max(0, depth - 1)
    }
  }
  return lines
}

function numberOf(match: RegExpMatchArray) {
  return Number(match[1] ?? match[2] ?? match[3] ?? match[4])
}

// A reference like ①~⑤ in the prompt is not the fourth option.
function fourthAt(content: string, stem = false) {
  if (!stem && content.search(fourth) === 0) return 0
  const third = content.search(/[③ⓒⒸ]|(?:^|\s)(?:[C다][.)]|\(C\)|3\))/i)
  if (third < 0) return -1
  const last = content.slice(third).search(fourth)
  return last < 0 ? -1 : third + last
}

function solutionAt(content: string, complete: boolean, last: number) {
  if (complete) return label.exec(content)
  if (last < 0) return null
  const found = label.exec(content.slice(last))
  if (found) found.index += last
  return found
}

// A ⑤. on the same level as ④. continues the list. A deeper one is an answer.
function dottedAnswer(lines: Line[], i: number, first: Line) {
  const line = lines[i]!
  if (!bare.test(line.value) || (!line.depth && line.indent <= first.indent)) return false
  if (!line.value.startsWith('⑤')) return true
  let j = i - 1
  while (j >= 0 && !lines[j]!.value) j--
  const prior = lines[j]
  return (
    !prior ||
    prior.depth !== line.depth ||
    prior.indent !== line.indent ||
    !/④\.[^⑤]*$/.test(prior.value)
  )
}

const oxEntry = /^[①-⑳].*→\s*[ox]\s*$/i

function oxHeading(line: Line) {
  return line.level && /\bO\s*\/\s*X\b/i.test(line.stem) && !asks.test(line.stem)
}

// Dotted numbers normally start questions. Only reinterpret an entire list
// under a standalone problem heading, leaving original lines intact on a hold.
function markDottedChoices(lines: Line[], index: number) {
  const heading = lines[index]!
  if (!heading.level) return
  const title = heading.value.match(/^문[제항]\s*(?:\d+-)?(\d+)$/)
  if (!title) return
  let i = index + 1
  function next() {
    while (lines[i] && !lines[i]!.original.trim()) i++
    return lines[i++]
  }
  const prompt = next()
  if (!prompt || prompt.start || prompt.level || prompt.fenced || !asks.test(prompt.value)) return
  const options: Line[] = []
  let line = next()
  while (line?.start?.[5] === '.' && !line.level) {
    if (
      line.table ||
      line.bullet ||
      !line.value.startsWith(options.length + 1 + '. ') ||
      /[?？]/.test(line.stem) ||
      options.length === circles.length
    )
      return
    options.push(line)
    line = next()
  }
  if (
    !supportedCount(options.length) ||
    (line && !line.level && !line.closing && label.exec(line.value)?.index !== 0)
  )
    return
  heading.start = title
  heading.stem = ''
  for (const [j, option] of options.entries()) {
    option.start = null
    option.display = circles[j]! + ' ' + option.stem
    option.value = markers(option.display)
  }
}

function endOfBlock(lines: Line[], index: number, probing = false) {
  const first = lines[index]!
  const last = fourthAt(markers(first.stem), true)
  let complete = last >= 0
  let explaining = !!solutionAt(first.stem, false, last)
  let questionStem = asks.test(first.stem)
  const practice = oxHeading(first)
  let seenEntry = false
  let indented = false
  let blank = false
  let condition = 0
  let solutionDepth = 0
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (line.closing && line.depth === first.depth) return i + 1
    if (line.closing && line.depth === solutionDepth && solutionDepth) {
      if (!first.depth) return i + 1
      solutionDepth = 0
    }
    if (complete && /^<toggle\b/i.test(line.original) && !line.fenced) {
      // A following toggle may start a new question or unrelated lecture material.
      let j = i + 1
      while (j < lines.length && !lines[j]!.value && !lines[j]!.closing) j++
      const heading = lines[j]?.value ?? ''
      if (
        !solutionTitle.test(heading) &&
        label.exec(heading)?.index !== 0 &&
        !predictedAnswer.test(heading) &&
        !bare.test(heading)
      )
        return i
    }
    if (!line.raw.trim()) {
      blank ||= !line.original.trim()
      continue
    }
    const separate = blank
    blank = false
    const last = fourthAt(line.value)
    const deeper = line.indent > first.indent
    indented ||= first.bullet && deeper
    if (line.fenced) {
      complete ||= last >= 0
      continue
    }
    if (first.start && complete && line.depth > first.depth && !line.start)
      solutionDepth ||= line.depth
    const nested =
      solutionDepth || (first.depth && explaining) || (deeper && (explaining || indented))
    if (
      line.used ||
      (complete && line.table) ||
      (indented && !deeper && !solutionDepth && line.line !== lines[i - 1]!.line)
    )
      return i
    if (
      !nested &&
      (line.passage || line.value === '정답표' || (line.level && line.level <= (first.level || 6)))
    )
      return i
    const solution = solutionAt(line.value, complete, last)
    const dotted = complete && dottedAnswer(lines, i, first)
    const titled = solutionTitle.test(line.value)
    if (deeper && !explaining && (solution || dotted)) indented = true
    // A new paragraph below the last choice belongs to the lecture text.
    if (
      separate &&
      complete &&
      !(first.depth || deeper || explaining || nested || solution || titled || line.start) &&
      !lineOption.test(line.value)
    )
      return i
    if (line.start) {
      if (!first.start || (seenEntry && !explaining)) return i
      const next = numberOf(line.start)
      if (explaining) {
        // Numbered reasoning belongs to the note. A later number that asks something does not,
        // even when its choices are incomplete, so that the mistake is reported.
        if (!nested) {
          if (inlineRange.test(markers(line.stem))) return i
          const asking =
            questionLike.test(line.stem) ||
            /①\s.*②\s/.test(line.stem) ||
            /^①\s/.test(lines[i + 1]?.value ?? '')
          if (probing || (next > numberOf(first.start) && asking)) return i
          const { draft } = questionBody(lines.slice(i, endOfBlock(lines, i, true)))
          if (!draft.invalid && supportedCount(draft.item.options.length)) return i
        }
      } else if (
        !line.level &&
        !line.start[1] &&
        !/[?？]/.test(line.stem) &&
        ((!complete &&
          (next === 1 || next === condition + 1) &&
          (line.start[5] === ')' ||
            questionStem ||
            (line.start[2] && (condition || lines[i + 1]?.start?.[2] === '2')))) ||
          (condition >= 4 &&
            next === condition + 1 &&
            line.start[5] === ')' &&
            !lines[i + 1]?.value.startsWith('①')))
      )
        condition = next
      else return i
    }
    if (practice && oxEntry.test(line.value)) seenEntry = true
    if (!complete && !line.start) questionStem ||= asks.test(line.value)
    explaining ||= !!solution || (complete && titled) || !!((line.depth || indented) && dotted)
    complete ||= last >= 0
  }
  return lines.length
}

type Draft = ReturnType<typeof questionBody>['draft']

function textOf(lines: Line[]) {
  const visible = lines.filter((l) => l.raw || !l.original.trim())
  const base = Math.min(...visible.filter((l) => l.raw.trim()).map((l) => l.indent))
  return visible
    .map((l) =>
      l.fenced
        ? l.raw.slice(Math.min(base, l.indent))
        : l.raw.slice(base, l.indent) + (l.bullet ? l.decoration : '') + l.display,
    )
    .join('\n')
    .trim()
}

function splitChoices(body: string[], code: Set<number>) {
  const raw = body.join('\n')
  const visible = body.map((line, i) => (code.has(i) ? ' '.repeat(line.length) : line)).join('\n')
  const text = markers(visible).replace(
    /①\s*[~∼]\s*[④⑤]|`[^`\n]*`|<code>.*?<\/code>|\$[^$\n]*\$/gi,
    (token) => ' '.repeat(token.length),
  )
  // Inline choices can follow the stem. References in a later prose line are not a list.
  function candidates(pattern: RegExp) {
    let family = ''
    const matches: RegExpExecArray[] = []
    for (const match of text.matchAll(pattern)) {
      const token = match[0].toUpperCase()
      const kind = /[①-⑳]/.test(token)
        ? 'circle'
        : /[Ⓐ-Ⓩ]/.test(token)
          ? 'letter'
          : /[가-힣]/.test(token)
            ? 'hangul'
            : 'plain'
      if (
        !family ||
        (choice(token) === 0 &&
          matches.length < 4 &&
          (family === 'hangul' || pattern === numeric) &&
          matches.every((m, i) => choice(m[0]) === i))
      ) {
        if (choice(token) !== 0) continue
        const start = text.lastIndexOf('\n', match.index) + 1
        if (start > 0 && text.slice(start, match.index).trim()) continue
        matches.length = 0
        family = kind
      }
      if (kind === family) matches.push(match)
    }
    return matches
  }
  const labels = candidates(option)
  const numbers = candidates(numeric)
  // Numbered conditions may precede the choices. Any other mix is held as it is.
  const conditions =
    supportedCount(labels.length) && numbers.every((m) => m.index < labels[0]!.index)
  const matches =
    labels.length >= 4 && numbers.length >= 4 && !conditions
      ? [...labels, ...numbers].sort((a, b) => a.index - b.index)
      : labels.length >= 4 || (numbers.length < 4 && labels.length)
        ? labels
        : numbers
  const prompt = raw.slice(0, matches[0]?.index).trim()
  const options = matches.map((m, i) =>
    raw.slice(m.index + m[0].length, matches[i + 1]?.index).trim(),
  )
  // 슬래시가 모든 보기 사이에 반복될 때만 구분자로 본다. 분수나 경로의 일부는 보존한다.
  if (
    supportedCount(options.length) &&
    options.slice(0, -1).every((value) => /\S[ \t]+\/$/.test(value)) &&
    !options.at(-1)!.endsWith('/') &&
    matches.every((m, i) => !i || /[ \t]/.test(text[m.index - 1]!))
  ) {
    for (let i = 0; i < options.length - 1; i++) options[i] = options[i]!.slice(0, -1).trimEnd()
  }
  return { prompt, options, ordered: matches.every((m, i) => choice(m[0]) === i) }
}

// A digit that may be the number or the value of a choice.
const unclear = '\0'
const keyPattern =
  /^(?:\(([①-⑳ⓐ-ⓩⒶ-ⓏA-Z가나다라마\d])\)|([①-⑳ⓐ-ⓩⒶ-ⓏA-Z가나다라마\d]))(?:번)?(?:이다|입니다|이에요|예요)?(?:[.,]|(?=\s|$))\s*/i

const extraAnswer = /^\(?[①-⑤Ⓐ-ⒺA-E1-5]\)?(?:번)?도\s*정답(?:입니다|이다|이에요|으로|[.!]|$)/i
const alternative =
  /^(?:\(\s*)?(?:또는|혹은|및|\/|와|과|&|or\b|and\b)\s*\(?[①-⑳ⓐ-ⓩⒶ-ⓏA-E1-5가나다라마]/i

function questionBody(lines: Line[]) {
  const first = lines[0]!
  const number = numberOf(first.start!)
  const body: string[] = []
  const code = new Set<number>()
  const note: string[] = []
  const answers: {
    line: number
    token: string
    one?: string | undefined
    rest?: string
    bare?: boolean
  }[] = []
  let explaining = false
  let pending = 0
  let complete = false
  let indent = first.bullet ? (lines.slice(1).find((l) => l.raw.trim())?.indent ?? 0) : 0
  let choicesFence = false
  let codeFence = false
  let choosing = false
  let extraKey = false
  for (const [i, line] of lines.entries()) {
    if (!line.raw && (line.original.trim() || lines[i - 1]?.line === line.line)) continue
    const target = explaining ? note : body
    if (line.fenced) {
      if (/^(?:`{3,}|~{3,})/.test(line.value)) {
        if (
          !explaining &&
          !codeFence &&
          (choicesFence || /^(?:①|[A가][.)]|1\))/.test(lines[i + 1]?.value ?? ''))
        ) {
          choicesFence = !choicesFence
          continue
        }
        codeFence = !codeFence
      }
      if (choicesFence) complete ||= fourthAt(line.value) >= 0
      else if (!explaining) code.add(body.length)
      target.push(line.display.slice(Math.min(indent, line.indent)))
      continue
    }
    const display = i ? line.display : first.stem
    const content = markers(display)
    if (explaining && answers.length && extraAnswer.test(content)) extraKey = true
    const last = fourthAt(content, !i)
    const dotted = !explaining && complete && dottedAnswer(lines, i, first)
    const found = dotted ? null : solutionAt(content, complete, last)
    const title = complete && (line.depth || line.bullet) && solutionTitle.test(content)
    complete ||= last >= 0
    if (title || (line.bullet && found)) {
      const next = lines.slice(i + 1).find((l) => l.value)
      if (line.bullet) indent = next?.indent ?? indent
      if (title) {
        explaining = true
        if (/^[①-⑳]/.test(next?.value ?? '')) pending = line.line
        else if (!/^(해설|풀이)$/.test(content) && !label.test(next?.value ?? ''))
          answers.push({ line: line.line, token: '' })
        continue
      }
    }
    let offset = found ? found.index + found[0].length : 0
    let labeled = false
    // 줄 가운데의 해설·풀이는 쌍점이나 대괄호가 있을 때만 표지로 본다. 보기 문장의 낱말일 수 있다.
    if (found?.[1] && (!explaining || !found.index) && (!found.index || /[:\]]/.test(found[0]))) {
      if (found.index) target.push(display.slice(0, found.index).trimEnd())
      explaining = true
      pending = 0
      const nested = label.exec(content.slice(offset))
      if (
        !nested ||
        nested.index ||
        nested[1] ||
        !keyPattern.test(content.slice(offset + nested[0].length))
      ) {
        note.push(display.slice(offset))
        continue
      }
      offset += nested[0].length
      labeled = true
    }
    const tail = content.slice(offset)
    const key = keyPattern.exec(tail)
    if (found && !found[1] && (!found.index || (!explaining && (key || found[0].includes(':'))))) {
      if (found.index) target.push(display.slice(0, found.index).trimEnd())
      labeled = true
    }
    if (labeled || dotted || (pending && content.trim())) {
      if (!tail.trim()) {
        pending = line.line
        continue
      }
      const rest = tail.slice(key?.[0].length)
      if (
        key &&
        /(?:^|\s)(?:정답은?|답|answer(?=\s*:))\s*:?\s*[①-⑳ⓐ-ⓩⒶ-ⓏA-Z가나다라마\d]/i.test(rest)
      )
        extraKey = true
      const multiple =
        key &&
        (alternative.test(rest) ||
          extraAnswer.test(rest) ||
          (!key[0].includes('.') &&
            /^\(?[①-⑳ⓐ-ⓩⒶ-ⓏA-E1-5가나다라마]\)?(?:번)?(?:도\s*정답|[,.]|$|\s)/i.test(rest)) ||
          /^\d+\.\s*[①-⑳ⓐ-ⓩⒶ-ⓏA-E]\s*,?\s*\d+[.)]/i.test(tail))
      const token = multiple ? tail : (key?.[1] ?? key?.[2] ?? tail.trim())
      answers.push({
        line: line.line,
        token,
        one: key?.[0].includes(',') ? undefined : (key?.[1] ?? key?.[2]),
        rest,
        bare: /^\d(?!번)/.test(key?.[0] ?? ''),
      })
      pending = 0
      explaining = true
      const reason = display
        .slice(offset + (key?.[0].length ?? tail.length))
        .replace(/^(?:\[(?:해설|풀이)\]\s*:?|(?:해설|풀이)\s*:)\s*/, '')
      if (reason) note.push(reason)
    } else {
      const padding = line.raw.slice(Math.min(indent, line.indent), line.indent)
      choosing ||= lineOption.test(content)
      const prefix = explaining || (line.bullet && !choosing) ? line.decoration : ''
      target.push(i && display ? padding + prefix + display : display)
    }
  }
  if (pending) answers.push({ line: pending, token: '' })
  const { prompt, options, ordered } = splitChoices(body, code)
  for (const answer of answers) {
    const { one = '', rest = '' } = answer
    const chosen = options[choice(one)]
    if (!chosen) continue
    // "정답 ② 4.5 m/s" repeats the option. It is not a second answer.
    const value = markers(chosen)
    if (
      /[①-⑤]/.test(one) &&
      rest.startsWith(value) &&
      !/^[\w가-힣]/.test(rest.slice(value.length))
    ) {
      if (alternative.test(rest.slice(value.length).trimStart())) extraKey = true
      answer.token = one
    }
    // In "① 1 ② 3 ③ 5", "정답 3" may be ② or ③.
    const same = new RegExp('^\\$?' + one + '(?![\\d.,]*\\d)')
    if (answer.bare && !same.test(chosen) && options.some((o) => same.test(markers(o))))
      answer.token = unclear
  }
  const explanationText = note.join('\n').trim()
  const item: Original = { number, prompt, options }
  if (explanationText) item.note = explanationText
  let issue = ''
  if (options.length && !supportedCount(options.length))
    issue = '보기가 ' + options.length + '개예요. 4지선다와 5지선다만 넣을 수 있어요.'
  else if (options.length) {
    if (!ordered) issue = '보기 번호와 순서를 확인해 주세요.'
    else if (!prompt) issue = '질문이 비어 있어요.'
    else if (options.some((o) => !o)) issue = '내용이 없는 보기가 있어요.'
    else if (!Number.isSafeInteger(number) || number < 1)
      issue = '문항 번호를 1 이상으로 넣어 주세요.'
  }
  if (extraKey) issue = '정답을 하나로 정할 수 없어요. 정답 표시를 확인해 주세요.'
  if (options.length && lines.some((l) => !l.fenced && predictedAnswer.test(l.value)))
    issue = '예상 정답이 있어요. 확인한 답을 정답으로 표시해 주세요.'
  const draft = { first, lines, item, invalid: !!issue }
  return { draft, answers, issue }
}

export function splitNotes(text: string, mode: 'mixed' | 'workbook' = 'mixed'): Notes {
  const lines = linesOf(text)
  markTables(lines)
  // 다음 문제가 더 깊은 제목이면 앞 문항의 해설 경계를 찾을 때에도 보기임을 알아야 한다.
  for (const [i, line] of lines.entries())
    if (line.start && !line.table) markDottedChoices(lines, i)
  const problems: Notes['problems'] = []
  const items: Original[] = []
  const drafts = new Map<number, Draft>()
  const passages: Line[][] = []
  const shared: { line: Line; from: number; to: number; prompt: string }[] = []
  const short: Line[] = []
  const consumed = new Set<Line>()
  function report(line: number, number: number, reason: string) {
    problems.push({ line, number, message: number + '번은 ' + reason })
  }
  function setKey(draft: Draft, token: string, line: number) {
    const { item } = draft
    const { number } = item
    const key = keys.slice(0, item.options.length)[choice(token)]
    if (key && (!item.key || key === item.key)) {
      item.key = key
      return
    }
    draft.invalid = true
    const reason = !token
      ? '정답 표시 뒤에 답이 없어요.'
      : token === unclear
        ? '정답의 숫자가 보기 번호인지 값인지 알 수 없어요. ③처럼 적어 주세요.'
        : token.length > 1
          ? '정답을 하나로 정할 수 없어요. 정답 표시를 확인해 주세요.'
          : !key
            ? '정답이 보기 범위를 벗어났어요. ①부터 ' +
              circles[item.options.length - 1] +
              '까지 중에서 골라 주세요.'
            : `정답이 ${circles[keys.indexOf(item.key!)]}와 ${circles[keys.indexOf(key)]}로 달라요. 정답을 확인해 주세요.`
    report(line, number, reason)
  }
  let context = -1
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!
    if (line.passage) {
      const end = endOfBlock(lines, i)
      passages.push(lines.slice(i, end))
      context = -1
      i = end
    } else if (line.start && !line.table) {
      const end = endOfBlock(lines, i)
      const block = lines.slice(i, end)
      const { draft, answers, issue } = questionBody(block)
      const { item } = draft
      const { number } = item
      if (
        oxHeading(line) &&
        !answers.length &&
        !item.note &&
        !block.some((l) => predictedAnswer.test(l.value))
      ) {
        const entries = block.filter((l) => !l.fenced && lineOption.test(l.value))
        if (entries.length && entries.every((l) => oxEntry.test(l.value))) {
          context = -1
          i = end
          continue
        }
      }
      const group = inlineRange.exec(markers(item.prompt))
      if (group && item.options.length)
        shared.push({
          line,
          from: Number(group[1]),
          to: Number(group[2]),
          prompt: item.prompt.slice(group[0].length).trim(),
        })
      if (item.options.length) for (const part of block) consumed.add(part)
      const reportable =
        answers.length > 0 ||
        !!line.start[1] ||
        questionLike.test(line.stem || item.prompt.split('\n', 1)[0]!)
      if (!item.options.length) {
        if (reportable) short.push(line)
        else if (mode === 'workbook') report(line.line, number, '보기가 없어요.')
      } else if (draft.invalid) {
        if (reportable || mode === 'workbook' || item.options.length >= 4)
          report(line.line, number, issue)
      } else {
        if (context >= 0 && !line.bullet && !line.depth) {
          const before = lines.slice(context, i)
          const prefix = textOf(before)
          if (prefix) {
            item.prompt = prefix + '\n\n' + item.prompt
            draft.lines = [...before, ...block]
          }
        }
        if (line.depth) {
          // Only remove enclosing toggle tags as a pair. A title or another question owns the wrapper.
          const closing = block.at(-1)!
          const closesToggle =
            closing.closing &&
            closing.depth === line.depth &&
            /^<\/toggle\b/i.test(closing.original)
          let wrapped = false
          for (let j = i - 1; j >= 0; j--) {
            const part = lines[j]!
            if (part.raw.trim() || part.closing) break
            if (/^<toggle\b/i.test(part.original)) {
              if (closesToggle) {
                draft.lines.push(...lines.slice(j, i))
                wrapped = true
              }
              break
            }
            if (/^<(?:details|summary)\b/i.test(part.original)) draft.lines.push(part)
            if (/^<details\b/i.test(part.original)) break
          }
          if (closesToggle && !wrapped) draft.lines.pop()
        }
        const previous = drafts.get(number)
        if (previous) {
          previous.invalid = true
          report(line.line, number, '문항 번호가 중복됐어요. 다른 번호를 넣어 주세요.')
        } else {
          drafts.set(number, draft)
          for (const a of answers) setKey(draft, a.token, a.line)
        }
      }
      const dedented = block.some((part) => part.indent > line.indent && !part.fenced)
      context =
        !draft.invalid && item.options.length && (line.depth || line.bullet || dedented) ? end : -1
      i = end
    } else {
      if (line.table || line.level || line.bullet || (!line.value && lines[i - 1]?.value))
        context = -1
      i++
    }
  }
  if (short.length)
    problems.push({
      line: short[0]!.line,
      message: '보기가 없는 문제 ' + short.length + '개는 개념 자료에 그대로 뒀어요.',
    })
  for (const { table, line } of lines) {
    for (const [n, token] of table ?? []) {
      const number = Number(n)
      const draft = drafts.get(number)
      if (draft) setKey(draft, token, line)
      else problems.push({ line, number, message: number + '번 정답에 해당하는 문항이 없어요.' })
    }
  }
  // Use only the parsed stem. The question can precede the last condition on the same line.
  const candidates = shared.length ? [...drafts.values()] : []
  for (const { line, from, to, prompt } of shared) {
    const number = numberOf(line.start!)
    const ownsRange =
      number === from && Number.isSafeInteger(to) && to > from && to - from < maxDirectQuestions
    const members = ownsRange
      ? candidates.filter(
          (d) => d.first.line >= line.line && d.item.number >= from && d.item.number <= to,
        )
      : []
    if (
      !ownsRange ||
      members.length !== to - from + 1 ||
      members[0]?.first !== line ||
      members.some((d, i) => {
        if (d.invalid || d.item.number !== from + i) return true
        if (!i) return false
        const stem = markers(d.item.prompt)
        const reference = /^(\d+)\s*번\s*자료/.exec(stem)
        return inlineRange.test(stem) || (!!reference && Number(reference[1]) !== from)
      }) ||
      !prompt ||
      revealsAnswer(prompt) ||
      label.test(prompt) ||
      /[①-⑳ⓐ-ⓩⒶ-Ⓩ]/.test(prompt)
    ) {
      for (const member of members) member.invalid = true
      const head = drafts.get(number)
      if (head?.first === line) head.invalid = true
      report(line.line, number, '공통 자료와 문항 범위를 확인해 주세요.')
      continue
    }
    for (const { item } of members.slice(1))
      item.prompt = from + '번 공통 자료와 질문\n' + prompt + '\n\n' + item.prompt
  }
  for (const draft of drafts.values()) {
    const { first, item } = draft
    if (draft.invalid) continue
    if (items.length >= maxDirectQuestions) {
      const reason = `한 번에 ${maxDirectQuestions}문항까지만 넣을 수 있어요. 나눠서 넣어 주세요.`
      report(first.line, item.number, reason)
      continue
    }
    items.push(item)
    for (const line of draft.lines) line.used = true
  }
  for (const parts of passages) {
    const [, from = 0, to = 0] = parts[0]!.passage!.map(Number)
    const matches = items.filter((q) => q.number >= from && q.number <= to)
    const prefix = textOf(parts.slice(1))
    if (matches.length && prefix) {
      for (const item of matches) item.prompt = prefix + '\n\n' + item.prompt
      for (const line of parts) line.used = true
    }
    if (!matches.length || matches.length !== to - from + 1) {
      const missing: string[] = []
      if (to >= from && to - from < maxDirectQuestions && Number.isSafeInteger(to)) {
        const found = new Set(matches.map((q) => q.number))
        for (let n = from; n <= to; n++) if (!found.has(n)) missing.push(n + '번')
      }
      const numbers = missing.join(', ') || from + '~' + to + '번'
      problems.push({
        line: parts[0]!.line,
        message: `공통 지문에 해당하는 ${numbers} 문항을 찾을 수 없어요.`,
      })
    }
  }
  // A section consisting entirely of extracted questions would leave a heading-only chapter.
  let moved = false
  let retained = false
  for (const line of lines.toReversed()) {
    if (line.used) moved = true
    else if (!line.raw.trim()) continue
    else if (line.level && !line.start) {
      if (moved && !retained) line.used = true
      retained = false
      moved = false
    } else retained = true
  }
  const source: string[] = []
  for (const line of lines) {
    if (line.used) continue
    if (mode === 'workbook' && line.raw.trim() && !consumed.has(line) && !line.start)
      problems.push({
        line: line.line,
        message: '어느 문항의 내용인지 알 수 없어요. 문항 번호를 확인해 주세요.',
      })
    source.push(line.original)
  }
  return { source: source.join(''), items, problems: problems.sort((a, b) => a.line - b.line) }
}

/** 문제를 옮기면 원문에서 사라지는 줄이 있을 때 그 이유. 없으면 빈 문자열. */
export function moveProblem(text: string, { items, source, problems }: Notes) {
  if (!items.length || !problems.length) return ''
  // The parser caps items and leaves extra questions in the source.
  if (items.length === maxDirectQuestions && splitNotes(source).items.length)
    return `문제는 모두 ${maxDirectQuestions}개까지 넣을 수 있어요. 원문을 나눠 주세요.`
  // A shared passage or answer table can include both valid and unmatched numbers.
  const lines = text.split(/\r\n?|\n/)
  const count = (all: string[], text: string) => all.filter((l) => l === text).length
  const retained = source.split(/\r\n?|\n/)
  const missing = problems.find(({ line }) => {
    const text = lines[line - 1]!
    return count(retained, text) < count(lines, text)
  })
  return missing
    ? `문제를 옮기면 ${missing.line}번째 줄이 사라져요. 먼저 이 줄을 확인해 주세요.`
    : ''
}
