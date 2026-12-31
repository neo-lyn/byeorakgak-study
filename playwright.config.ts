import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser',
  timeout: 20000,
  use: {
    channel: process.env.BG_BROWSER || 'chrome',
    locale: 'ko-KR',
    reducedMotion: 'reduce',
  },
})
