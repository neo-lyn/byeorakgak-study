import { StudyStore } from '../adapters/study-store.ts'
import { chemistry } from '../examples/chemistry.ts'

// Only the build runs SQLite. The walkthrough replays the two attempts in an empty library.
export function chemistryTour() {
  const store = new StudyStore(':memory:')
  try {
    store.install(chemistry)
    function reading() {
      return { book: store.library()[0]!, chapter: store.book(chemistry.id) }
    }
    function attempt(blank: ReturnType<typeof store.start>, optionId: string) {
      const id = blank.id
      const selected = store.save(id, 0, {
        cursor: 0,
        questionId: blank.items[0]!.id,
        answer: { kind: 'choice', optionId, guessed: false },
      })
      store.submit(id, 1, id)
      return { blank, selected, result: { ...reading(), data: store.review(id) } }
    }
    const first = reading()
    const water = attempt(store.start(chemistry.id), 'b')
    const change = water.result.data.changes[0]!
    store.apply(water.blank.id, change.conceptId, change.base)
    const revised = reading()
    const ammonia = attempt(store.followUp(water.blank.id, change.conceptId), 'c')
    return { first, water, revised, ammonia }
  } finally {
    store.close()
  }
}
