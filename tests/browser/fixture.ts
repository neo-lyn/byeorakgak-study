import { test as base } from '@playwright/test'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { averages } from '../../examples/lessons.ts'

export const test = base.extend<{ bookURL: string }>({
  bookURL: async ({ context }, use) => {
    const store = new StudyStore(':memory:')
    store.install(averages)
    const app = await serve(store, 0)
    try {
      await use(app.url)
    } finally {
      await context.close()
      await app.close()
      store.close()
    }
  },
})
export { expect } from '@playwright/test'
