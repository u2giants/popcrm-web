import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // dist = build artifact; coverage = test:coverage output; src/components/ui = generated shadcn; shared-db = synced copy of the shared-db repo (don't lint vendored code); .claude/worktrees = other sessions' linked worktrees
  globalIgnores(['dist', 'coverage/**', 'src/components/ui/**', 'shared-db/**', '.claude/worktrees/**']),
  {
    // Node background jobs and their tests (workers/**/*.mjs) run under Node,
    // not the browser: recommended JS rules with Node globals.
    files: ['**/*.mjs'],
    extends: [
      js.configs.recommended,
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Every worker log line goes through workers/lib/log.mjs (issue #138).
    files: ['workers/**/*.mjs'],
    ignores: ['workers/**/*.test.mjs', 'workers/lib/log.mjs'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // HMR-only dev rule; not a production-correctness issue.
      'react-refresh/only-export-components': 'off',
      // Targeted `as any` escape hatches from legacy field typing — keep visible as warnings.
      '@typescript-eslint/no-explicit-any': 'warn',
      // Opinionated newer rule; our effect setState patterns are intentional.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    // Rules that need type information (issue #140). Limited to src/, which
    // keeps lint fast and is the code a TypeScript project covers.
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Write `void doThing()` only when doThing handles its own failure.
      '@typescript-eslint/no-floating-promises': 'error',
      // JSX handlers may be async, but each must show or report its own failure:
      // this rule cannot check that. The existing ones were reviewed in #140.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/no-deprecated': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
])
