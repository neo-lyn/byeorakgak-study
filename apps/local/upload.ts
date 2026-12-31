import { isChoiceKey, supportedCount } from '../../core/choices.ts'
import { sectionsOf, assign, maxSections, maxSectionBytes } from '../../core/outline.ts'
import type { Original, StudyInput } from '../../core/build.ts'
import { maxAIQuestions, maxDirectQuestions } from '../../core/notes.ts'
import { indexText } from '../../core/sources.ts'
import { StudyError } from '../../core/study-error.ts'
import { BadInput, fields, text, index } from './input.ts'

export function upload(data: unknown, direct = false): StudyInput {
  fields(data, 'name', 'course', 'chapter', 'text', 'workbook')
  const name = text(data.name)
  const course = text(data.course).trim()
  const chapter = text(data.chapter).trim()
  if (
    name.length > 255 ||
    course.length > 100 ||
    chapter.length > 140 ||
    /[\\/:\r\n]/.test(name) ||
    /[\r\n]/.test(course + chapter)
  )
    throw new BadInput()
  if (typeof data.text !== 'string' || !data.text.isWellFormed()) throw new BadInput()
  const source = indexText(name, Buffer.from(data.text))
  const parts = sectionsOf(source)
  if (parts.length > maxSections)
    throw new StudyError('한 번에 30절까지 처리할 수 있어요. 원문을 나눠 주세요.')
  if (!direct && parts.length === 1 && Buffer.byteLength(source.text) > maxSectionBytes)
    throw new StudyError('한 절을 6,000바이트 이내로 나누어 주세요.')
  const maxQuestions = direct ? maxDirectQuestions : maxAIQuestions
  if (!Array.isArray(data.workbook) || data.workbook.length > maxQuestions) throw new BadInput()
  const workbook: Original[] = data.workbook.map((item) => {
    const known = item && typeof item === 'object' && Object.hasOwn(item, 'key')
    const linked = item && typeof item === 'object' && Object.hasOwn(item, 'section')
    const noted = item && typeof item === 'object' && Object.hasOwn(item, 'note')
    fields(
      item,
      'number',
      'prompt',
      'options',
      ...(known ? ['key'] : []),
      ...(linked ? ['section'] : []),
      ...(noted ? ['note'] : []),
    )
    const number = index(item.number)
    if (!Array.isArray(item.options) || !supportedCount(item.options.length) || number < 1)
      throw new BadInput()
    const key = item.key
    if (key !== undefined && !isChoiceKey(key, item.options.length)) throw new BadInput()
    if (
      noted &&
      (typeof item.note !== 'string' ||
        item.note.length > 4000 ||
        !item.note.isWellFormed() ||
        item.note.includes('\0'))
    )
      throw new BadInput()
    const note = typeof item.note === 'string' ? item.note.trim() : undefined
    return {
      number,
      ...(linked ? { section: index(item.section) } : {}),
      prompt: text(item.prompt),
      options: item.options.map(text),
      ...(key ? { key } : {}),
      ...(note ? { note } : {}),
    }
  })
  if (workbook.some((q) => !assign(parts, q)))
    throw new StudyError('문항마다 근거가 되는 절을 확인하세요.')
  if (new Set(workbook.map((q) => q.number)).size !== workbook.length)
    throw new StudyError('중복된 문항 번호를 확인하세요.')
  return { course, chapter, source, workbook }
}
