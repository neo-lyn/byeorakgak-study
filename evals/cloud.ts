import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { configuredCloud, type OllamaCloud } from '../adapters/ollama-cloud.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { buildLesson } from '../core/build.ts'
import { buildDirect } from '../core/direct.ts'
import type { StudyModel } from '../core/model.ts'
import { StudyError } from '../core/study-error.ts'
import { cases, checkBaseline, checkOptions } from './cases.ts'

const limit = 8
export async function evaluateCloud(args: string[], configure: () => OllamaCloud | undefined) {
  const calls: string[] = []
  const restored: number[] = []
  const issues: string[] = []
  const scenarios = cases.slice(0, 2)
  const report = {
    calls,
    restored,
    issues,
    sources: scenarios.map(({ input }) => input.source.hash),
  }
  if (args.length !== 1 || args[0] !== '--confirm')
    return {
      ...report,
      status: 'blocked',
      reason:
        '합성 자료만 Ollama Cloud에 최대 8회 보냅니다. 실행 명령은 node evals/cloud.ts --confirm 입니다.',
    }
  const cloud = configure()
  if (!cloud) return { ...report, status: 'blocked', reason: 'Ollama Cloud 설정을 확인해 주세요.' }

  const approved = cloud.approve(limit)
  let stage = 'build'
  const model: StudyModel = {
    name: approved.name,
    async generate(request, signal) {
      stage = request.stage
      calls.push(stage)
      try {
        return await approved.generate(request, signal)
      } catch (error) {
        issues.push(stage + ' · ' + (error instanceof StudyError ? error.message : '요청 실패'))
        throw error
      }
    },
  }
  const store = new StudyStore(':memory:')
  try {
    for (const [index, scenario] of scenarios.entries()) {
      const { input } = scenario
      stage = 'build'
      // 첫 사례는 생성 6회와 계산 예시, 두 번째는 직접 만든 교재의 문단 작성·검수 2회입니다.
      const draft = index === 0 ? await buildLesson(input, model) : buildDirect(input)
      if (draft.status === 'held') {
        issues.push(...draft.issues.map((issue) => stage + ' · ' + issue.code))
        return { ...report, status: 'held' }
      }
      const { lesson } = draft
      stage = 'install'
      store.install(lesson)
      const q = store.solutions(lesson.id)[0]!
      const before = store.book(lesson.id)[0]!
      assert.equal(before.source.quote, input.source.text)
      assert.equal(store.coverage(lesson.id)?.status, 'linked')
      const key = q.options.find((option) => option.id === q.correctId)!
      assert.equal(key.text, scenario.expected)
      if (index === 0)
        issues.push(
          ...checkBaseline(scenario, key.text, before.explanation, q.solution),
          ...checkOptions(scenario, q.options),
        )

      stage = 'grade'
      const { id } = store.start(lesson.id)
      store.save(id, 0, {
        cursor: 0,
        questionId: q.id,
        answer: { kind: 'choice', optionId: q.options[index === 0 ? 0 : 2]!.id, guessed: false },
      })
      assert.equal(store.submit(id, 1, id).counts.incorrect, 1)
      stage = 'prepare'
      await store.prepareRevisions(id, model, { retry: true })
      const patch = store.proposals(id)[0]!
      if (patch.preparation !== 'ready') {
        issues.push(stage + ' · ' + patch.preparation + ' · ' + patch.reason)
        return { ...report, status: patch.preparation === 'held' ? 'held' : 'failed' }
      }
      assert.equal(patch.action, 'revise')
      assert.equal(patch.before, before.explanation)
      assert.notEqual(patch.before, patch.after)
      if (index === 1) assert.equal(patch.cloudWritten, true)

      stage = 'apply'
      assert.equal(store.apply(id, patch.conceptId, patch.base, patch.previewId), 2)
      const saved = store.book(lesson.id)[0]!
      assert.equal(saved.explanation, patch.after)
      assert.equal(saved.source.quote, input.source.text)
      stage = 'restore'
      assert.equal(store.restore(lesson.id, patch.conceptId, 2, 1), 3)
      const original = store.book(lesson.id)[0]!
      assert.equal(original.version, 3)
      assert.equal(original.explanation, before.explanation)
      assert.equal(original.source.quote, input.source.text)
      assert.equal(store.result(id).counts.incorrect, 1)
      restored.push(original.version)
    }
    return { ...report, status: issues.length > 0 ? 'held' : 'passed' }
  } catch {
    // Assertion errors and model output can contain untrusted text.
    return { ...report, status: 'failed', stage }
  } finally {
    store.close()
  }
}

if (import.meta.main) {
  const result = await evaluateCloud(process.argv.slice(2), () =>
    configuredCloud(resolve(import.meta.dirname, '..'), process.env),
  )
  console.log(JSON.stringify(result))
  if (result.status !== 'passed') process.exitCode = 1
}
