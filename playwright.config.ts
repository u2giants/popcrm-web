import { defineConfig } from '@playwright/test'

// Browser checks of the running preview (#145). They read live data, so nothing
// from the page may be kept: no screenshot, trace, video or report file.
export default defineConfig({
  testDir: './e2e',
  outputDir: './node_modules/.playwright',
  reporter: 'list',
  retries: 1,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: 'https://crm-dev.designflow.app',
    channel: 'chrome', // already on GitHub's machines, so nothing is downloaded
    screenshot: 'off',
    trace: 'off',
    video: 'off',
  },
})
