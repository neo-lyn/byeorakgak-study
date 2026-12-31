import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { StudyStore } from '../adapters/study-store.ts'
import { localModel } from '../adapters/llama.ts'
import { buildLesson } from '../core/build.ts'
import { cases, checkBaseline, checkOptions, transferAnswer } from './cases.ts'
import type { StudyModel } from '../core/model.ts'

const runtime = localModel({
  binary: process.env.BG_LLAMA ?? '',
  weights: process.env.BG_MODEL ?? '',
  name: 'Qwen3-4B-Instruct-2507-Q4_K_M',
})
const model: StudyModel = {
  name: runtime.name,
  async generate(req, signal) {
    const start = performance.now()
    const value = await runtime.generate(req, signal)
    console.log(
      JSON.stringify({ stage: req.stage, ms: Math.round(performance.now() - start), value }),
    )
    return value
  },
}
for (const scenario of cases) {
  const { input, response } = scenario
  console.log(JSON.stringify({ chapter: input.chapter, source: input.source.hash }))
  const root = mkdtempSync(join(tmpdir(), 'bg-eval-'))
  const path = join(root, 'evaluation.sqlite')
  let store = new StudyStore(path)
  try {
    const draft = await buildLesson(input, model)
    if (draft.status === 'held') {
      console.log(JSON.stringify({ issues: draft.issues }))
      process.exitCode = 1
      continue
    }
    const { lesson } = draft
    const q = lesson.questions[0]!
    const key = q.options.find((o) => o.id === q.correctId)!
    const issues = checkBaseline(scenario, key.text, lesson.sections[0]!.explanation, q.solution)
    issues.push(...checkOptions(scenario, q.options))
    store.install(lesson)
    const provided = store.solutions(lesson.id)
    if (
      provided.length !== input.workbook.length ||
      provided.some((item) => item.options.some((o) => !o.reason))
    )
      issues.push('제공 문항 해설 누락')
    const attempt = store.start(lesson.id)
    const answer =
      response === 'incorrect'
        ? { kind: 'choice' as const, optionId: q.options[0]!.id, guessed: false }
        : { kind: 'unknown' as const }
    store.save(attempt.id, 0, { cursor: 0, questionId: q.id, answer })
    const report = store.submit(attempt.id, 1, attempt.id)
    if (report.counts[response] !== 1) issues.push('응답 상태 불일치')
    await store.prepareRevisions(attempt.id, model)
    const patch = store.proposals(attempt.id)[0]
    if (patch?.action !== 'revise') throw new Error('교재 개선 제안 없음')
    store.apply(attempt.id, patch.conceptId, patch.base)
    store.close()
    store = new StudyStore(path)
    const saved = store.book(lesson.id)[0]!
    const coverage = store.coverage(lesson.id)!
    if (!saved.explanation.includes(patch.before) || saved.explanation === patch.before)
      issues.push('설명 누락 또는 변경 없음')
    if (
      saved.version !== 2 ||
      saved.explanation !== patch.after ||
      saved.source.quote !== input.source.text ||
      coverage.status !== 'linked'
    )
      issues.push('저장본 불일치')
    const follow = store.followUp(attempt.id, saved.id)
    if (follow.items[0]?.prompt === q.prompt) issues.push('같은 문항 재출제')
    const item = follow.items[0]!
    const optionId = transferAnswer(item)
    if (!optionId) {
      issues.push('새 문항의 독립 검토 필요')
      store.endForSolutions(follow.id, 0)
    } else {
      store.save(follow.id, 0, {
        cursor: 0,
        questionId: item.id,
        answer: { kind: 'choice', optionId, guessed: false },
      })
      if (store.submit(follow.id, 1, follow.id).counts.correct !== 1)
        issues.push('새 문항 채점 불일치')
      const stored = store.review(follow.id).questions[0]!
      const reasons = stored.options.map((o) => o.reason)
      console.log(JSON.stringify({ storedReasons: reasons, after: saved.explanation }))
      if (response === 'unknown') {
        for (const o of stored.options) {
          const required = o.text.includes('연장')
            ? '예약이 있는 책은 연장할 수 없다'
            : '다음 개관일에 반납한다'
          if (!o.reason.includes(required) || /휴관일이므로 연장|통보는 필요 없/.test(o.reason))
            issues.push('근거 오류 ' + o.id)
        }
      } else if (!reasons.every((r) => r.includes('40'))) issues.push('재계산 근거 누락')
    }
    store.restore(lesson.id, saved.id, 2, 1)
    store.close()
    store = new StudyStore(path)
    const restored = store.book(lesson.id)[0]!
    if (
      restored.version !== 3 ||
      restored.explanation !== patch.before ||
      restored.source.quote !== saved.source.quote ||
      store.result(attempt.id).counts[response] !== 1
    )
      issues.push('복원본 불일치')
    console.log(
      JSON.stringify({
        response,
        issues,
        version: saved.version,
        restored: restored.version,
        independentlyChecked: !!optionId,
        linked: coverage.counts,
        transfer: follow.items[0]?.prompt,
      }),
    )
    if (issues.length) process.exitCode = 1
  } catch (e) {
    console.error(e instanceof Error ? e.message : '평가 도중 오류')
    process.exitCode = 1
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
}
