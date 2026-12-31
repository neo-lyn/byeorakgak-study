import { useEffect, useState } from 'react'
import { ambiguityReason } from '../../../core/ambiguity.ts'
import { comparableChoice } from '../../../core/arithmetic.ts'
import { revealsAnswer } from '../../../core/assessment.ts'
import type { Original } from '../../../core/build.ts'
import { assign, sectionsOf, type Part } from '../../../core/outline.ts'
import { maxDirectQuestions } from '../../../core/notes.ts'

export type Upload = {
  course: string
  chapter: string
  name: string
  text: string
  workbook: Original[]
}
export type Provider = 'direct' | 'local' | 'chatgpt' | 'ollama'
export type Pdf = { pages: string[]; from: number; to: number; limited: boolean; locked?: boolean }
export type Draft = Upload & {
  pdf: Pdf | null
  undoMove: { text: string; workbook: Original[]; pdf: Pdf | null } | null
  paste: string
  manual: boolean
  provider: Provider | null
}
export const blank: Draft = {
  course: '',
  chapter: '',
  name: '붙여넣기.txt',
  text: '',
  workbook: [],
  pdf: null,
  undoMove: null,
  paste: '',
  manual: false,
  provider: null,
}

export function useImportDraft() {
  const [form, setForm] = useState(blank)
  const dirty = !!(
    form.course ||
    form.chapter ||
    form.text ||
    form.workbook.length ||
    form.paste ||
    form.pdf
  )
  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function update(change: Partial<Draft>) {
    setForm((previous) => {
      const next = { ...previous, ...change }
      if (change.text !== undefined || change.workbook) next.undoMove = change.undoMove ?? null
      if (
        change.text !== undefined &&
        (!change.workbook || change.undoMove) &&
        previous.workbook.some((q) => q.section)
      ) {
        // Renaming a heading keeps its text, so the chosen sections still point to the same part.
        const moved = () => {
          const [before, after] = [sectionsOf(previous), sectionsOf(next)]
          const body = (text: string) => text.slice(text.indexOf('\n') + 1).trim()
          return (
            before.length !== after.length ||
            after.some((p, i) => {
              const old = before[i]!
              return p.title !== old.title && body(p.text) !== body(old.text)
            })
          )
        }
        if (change.name !== undefined || [...next.text].length > 40000 || moved()) {
          next.workbook = next.workbook.map(({ section, ...q }) => q)
        }
      }
      return next
    })
  }
  return { form, update, dirty }
}

export function collectionProblem(workbook: Original[], items: Original[]) {
  const duplicate = items.find((item) => workbook.some((q) => item.number === q.number))
  if (duplicate) return duplicate.number + '번은 이미 넣었어요. 번호를 확인해 주세요.'
  if (workbook.length + items.length > maxDirectQuestions)
    return '문제는 모두 ' + maxDirectQuestions + '개까지 넣을 수 있어요.'
  return ''
}

export type Fix = { index: number; field: string; label: string }

export function questionFixes(workbook: Original[], parts: Part[], provider: Provider) {
  const fixes: Fix[] = []
  for (const [index, q] of workbook.entries()) {
    function fix(field: string, label: string) {
      fixes.push({ index, field, label: (q.number || index + 1) + '번 ' + label })
    }
    if (
      !Number.isSafeInteger(q.number) ||
      q.number < 1 ||
      workbook.some((v, i) => i !== index && v.number === q.number)
    )
      fix('number', '번호 확인')
    if (provider === 'direct' && !q.key) fix('key', '정답표 입력')
    if (!q.prompt.trim() || q.prompt.length > 2000) fix('prompt', '문제 본문 확인')
    const option = q.options.findIndex((o) => !o.trim() || o.length > 2000)
    if (option !== -1) fix('option' + option, '보기 확인')
    const choices = q.options.map(comparableChoice)
    const repeated = choices.findIndex((o, i) => o && choices.indexOf(o) !== i)
    if (repeated !== -1) fix('option' + repeated, '같은 보기 고치기')
    if (repeated === -1 && option === -1) {
      const reason = ambiguityReason(q.prompt, q.options, q.key, q.note)
      if (reason?.kind === 'multiple') fix('prompt', '하나만 고르는 질문으로 수정')
      if (reason?.kind === 'note') fix('note', '해설의 복수 정답 또는 모호한 결론 확인')
      if (reason?.kind === 'equivalent') fix('option' + reason.index, '값이 같은 보기 확인')
      if (reason?.kind === 'condition') fix('prompt', '조건을 만족하는 보기와 정답표 확인')
    }
    const marked = [q.prompt, ...q.options].findIndex(revealsAnswer)
    if (marked !== -1) fix(marked ? 'option' + (marked - 1) : 'prompt', '정답 표시 지우기')
    if ((q.note?.length ?? 0) > 4000) fix('note', '해설 줄이기')
    if (parts.length > 1 && !assign(parts, q)) fix('section', '근거 절 선택')
  }
  return fixes
}
export function message(error: unknown) {
  return error instanceof Error ? error.message : '저장 상태를 확인해 주세요.'
}
