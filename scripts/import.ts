import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { alreadyRunning } from '../apps/local/endpoint.ts'
import { BadInput } from '../apps/local/input.ts'
import { upload } from '../apps/local/upload.ts'
import { buildDirect } from '../core/direct.ts'
import { directIssueMessage } from '../core/direct-issues.ts'
import { moveProblem, splitNotes } from '../core/notes.ts'
import { StudyError } from '../core/study-error.ts'
import { openBrowser } from './start.ts'

interface Request {
  file: string
  course: string
  chapter?: string | undefined
  url: string
  check?: boolean | undefined
}
interface Outcome {
  ok: boolean
  lines: string[]
  address?: string
}

async function ask(url: string, action: 'importDirect' | 'library', body: unknown) {
  const uncertain = '저장 결과를 확인할 수 없어요. 다시 넣기 전에 앱에서 서재를 확인해 주세요.'
  let response
  try {
    response = await fetch(url + '/api/' + action, {
      method: 'POST',
      redirect: 'error',
      headers: { origin: url, 'content-type': 'application/json', 'x-study-client': 'local' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    throw new StudyError(uncertain)
  }
  const result: unknown = await response.json().catch(() => null)
  if (response.ok && result) return result
  const error = result && typeof result === 'object' && 'error' in result ? result.error : ''
  throw new StudyError(typeof error === 'string' && error ? error : uncertain)
}

export async function importNotes({
  file,
  course,
  chapter,
  url,
  check,
}: Request): Promise<Outcome> {
  const fail = (...lines: string[]) => ({ ok: false, lines })
  const name = basename(file)
  if (!/\.(md|txt|markdown)$/i.test(name))
    return fail('TXT나 Markdown 파일을 넣어 주세요. PDF는 앱의 자료 가져오기에서 넣을 수 있어요.')
  if (!course.trim()) return fail('과목을 --course로 알려 주세요.')
  let bytes
  try {
    bytes = readFileSync(file)
  } catch {
    return fail('파일을 찾지 못했어요.')
  }
  const limit = '파일을 4만 자 이내로 나눠 주세요.'
  if (bytes.byteLength > 160000) return fail(limit)
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return fail('UTF-8 텍스트인지 확인해 주세요.')
  }
  if ([...text].length > 40000) return fail(limit)
  const notes = splitNotes(text)
  const moved = moveProblem(text, notes)
  if (moved || notes.problems.length)
    return fail(
      ...(moved ? [moved] : []),
      ...notes.problems.map((p) => p.line + '번째 줄 · ' + p.message),
    )
  const form = {
    name,
    course,
    chapter: chapter ?? name.replace(/\.[^.]+$/, '').slice(0, 140),
    text: notes.source,
    workbook: notes.items,
  }
  try {
    const built = buildDirect(upload(form, true))
    if (built.status === 'held') return fail(directIssueMessage(built.issues))
    const count = built.lesson.questions.length
    const summary = [form.course.trim(), form.chapter.trim(), '문제 ' + count + '개'].join(' · ')
    const reading = count
      ? []
      : ['문제가 없어 읽기만 할 수 있어요. 문제는 앱의 자료 가져오기에서 AI로 만들 수 있어요.']
    if (check)
      return {
        ok: true,
        lines: ['교재로 만들 수 있어요. ' + summary, ...reading, '아직 서재에 넣지 않았어요.'],
      }
    if (!(await alreadyRunning(url)))
      return fail('벼락각을 찾지 못했어요. npm start로 앱을 켜고 BG_PORT를 확인해 주세요.')
    const saved = await ask(url, 'importDirect', form)
    const lesson = saved && typeof saved === 'object' && 'lesson' in saved ? saved.lesson : ''
    const shelf = await ask(url, 'library', {})
    if (
      typeof lesson !== 'string' ||
      !Array.isArray(shelf) ||
      !shelf.some((book) => book?.id === lesson)
    )
      return fail('서재에서 교재를 찾지 못했어요. 앱에서 서재를 확인해 주세요.')
    const address = url + '/#/book/' + encodeURIComponent(lesson)
    return { ok: true, lines: ['교재를 만들었어요. ' + summary, ...reading, address], address }
  } catch (error) {
    if (error instanceof StudyError) return fail(error.message)
    if (error instanceof BadInput) return fail('과목, 단원과 파일 이름을 확인해 주세요.')
    throw error
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const usage =
    'node scripts/import.ts <노트 파일> --course <과목> [--chapter <단원>] [--check] [--open]'
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        course: { type: 'string' },
        chapter: { type: 'string' },
        check: { type: 'boolean' },
        open: { type: 'boolean' },
      },
    })
    if (positionals.length !== 1 || values.course === undefined) throw new TypeError()
    const result = await importNotes({
      file: resolve(positionals[0]!),
      course: values.course,
      chapter: values.chapter,
      url: 'http://127.0.0.1:' + (process.env.BG_PORT || '4173'),
      check: values.check,
    })
    for (const line of result.lines) (result.ok ? console.log : console.error)(line)
    if (!result.ok) process.exitCode = 1
    else if (values.open && result.address) await openBrowser(result.address)
  } catch (error) {
    console.error(error instanceof TypeError ? usage : '노트를 가져오지 못했어요.')
    process.exitCode = error instanceof TypeError ? 2 : 1
  }
}
