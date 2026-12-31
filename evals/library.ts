import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { cpus, release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { previewBackup } from '../adapters/backup.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { averages } from '../examples/lessons.ts'

const checkpoints = [10, 50, 100]
const submissionsPerBook = 5
const libraryReads = 11

function medianMs(samples: number[]) {
  const sorted = samples.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
  return Number(median.toFixed(1))
}

async function measure(store: StudyStore, directory: string) {
  console.log(
    JSON.stringify({
      node: process.version,
      sqlite: process.versions.sqlite,
      os: process.platform + ' ' + release(),
      arch: process.arch,
      cpu: cpus()[0]?.model,
      checkpoints,
      submissionsPerBook,
      questionsPerBook: averages.questions.length,
      libraryWarmups: 1,
      libraryReads,
      backupsPerCheckpoint: 1,
    }),
  )

  const submitTimes: number[] = []
  const latest = new Map<string, string>()
  for (let books = 1; books <= Math.max(...checkpoints); books++) {
    const lesson = { ...averages, id: 'lab-' + books, chapter: '교재 ' + books }
    store.install(lesson)
    for (let round = 0; round < submissionsPerBook; round++) {
      const attempt = store.start(lesson.id)
      assert.equal(attempt.items.length, averages.questions.length)
      for (const [cursor, question] of attempt.items.entries()) {
        store.save(attempt.id, cursor, {
          cursor,
          questionId: question.id,
          answer: { kind: 'unknown' },
        })
      }
      const start = performance.now()
      const report = store.submit(attempt.id, attempt.items.length, attempt.id)
      submitTimes.push(performance.now() - start)
      assert.equal(report.counts.unknown, attempt.items.length)
      latest.set(lesson.id, attempt.id)
    }

    if (!checkpoints.includes(books)) continue
    const submissions = books * submissionsPerBook
    assert.equal(submitTimes.length, submissions)
    const readTimes: number[] = []
    store.library()
    for (let read = 0; read < libraryReads; read++) {
      const start = performance.now()
      const shelf = store.library()
      readTimes.push(performance.now() - start)
      assert.equal(shelf.length, books)
      assert.deepEqual(new Map(shelf.map((book) => [book.id, book.latest] as const)), latest)
    }

    const start = performance.now()
    const backup = await store.backup()
    const backupMs = performance.now() - start
    const path = join(directory, 'backups', backup.filename)
    const backupBytes = statSync(path).size
    assert.ok(backupBytes > 0)
    assert.deepEqual(previewBackup(path), { lessons: books, attempts: submissions, drafts: 0 })
    console.log(
      JSON.stringify({
        books,
        submissions,
        libraryMedianMs: medianMs(readTimes),
        cumulativeSubmitMedianMs: medianMs(submitTimes),
        backupMs: Number(backupMs.toFixed(1)),
        backupBytes,
      }),
    )
  }
}

if (import.meta.main) {
  const directory = mkdtempSync(join(tmpdir(), 'byeorakgak-library-'))
  try {
    const store = new StudyStore(join(directory, 'study.sqlite'))
    try {
      await measure(store, directory)
    } finally {
      store.close()
    }
  } finally {
    rmSync(directory, { recursive: true, maxRetries: 10 })
  }
}
