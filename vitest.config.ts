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
    // No test may contact a live address (#145). The simulated browser would load
    // the address of every <iframe>; the setup file refuses everything else.
    setupFiles: ['./src/test/noNetwork.ts'],
    environmentOptions: {
      happyDOM: { settings: { navigation: { disableChildFrameNavigation: true } } },
    },
    include: ['src/**/*.test.{ts,tsx}', 'workers/**/*.test.mjs', 'shared/**/*.test.mjs'],
    exclude: ['node_modules', 'dist', 'shared-db/**'],
    // Only `npm run test:coverage` measures coverage. Files no test loads count
    // as 0%, so an untested screen shows up instead of being left out.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'workers/**/*.mjs', 'shared/**/*.mjs'],
      exclude: [
        '**/*.test.{ts,tsx,mjs}',
        '**/*.d.ts',
        'src/test/**',
        'workers/lib/fake-supabase.mjs', // test helper
        'src/components/ui/**', // generated shadcn
        'src/lib/database.types.ts', // generated from the database
      ],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportOnFailure: true,
    },
  },
})
