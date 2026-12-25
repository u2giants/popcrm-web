import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'workers/**/*.test.mjs', 'shared/**/*.test.mjs'],
    exclude: ['node_modules', 'dist', 'shared-db/**'],
  },
})
