import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

const uiPrimitives = 'src/components/ui/**'
const crmPages = 'features/crm/pages'
const crmRestricted = ['features/admin', 'features/settings', 'app']

function importBoundary(files, folders, relativeFolders = []) {
  const alias = `^@/(?:${folders.join('|')})(?:/|$)`
  const relative = `(?:^|/)\\.\\./(?:\\./)*(?:src/)?(?:${[...folders, ...relativeFolders].join('|')})(?:/|$)`
  const regex = `${alias}|${relative}`
  const message = 'Import from a lower layer. See docs/architecture.md#frontend-layers.'

  // Escape slashes for the selector's regex literal.
  const selectorRegex = regex.replaceAll('/', '\\x2f')
  return {
    files,
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex, message }] }],
      'no-restricted-syntax': ['error', {
        selector: `ImportExpression[source.value=/${selectorRegex}/]`,
        message,
      }],
    },
  }
}

export default defineConfig([
  // dist and coverage are generated; shared-db and .claude/worktrees are separate repositories.
  globalIgnores(['dist', 'coverage/**', 'shared-db/**', '.claude/worktrees/**']),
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
    ignores: [uiPrimitives],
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
    ignores: [uiPrimitives],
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
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
    },
  },
  importBoundary(['src/lib/**/*.{ts,tsx,mjs}'], ['components', 'features', 'app', 'auth', 'pages']),
  // Shadcn primitives only get the import boundary rule.
  {
    files: ['src/components/ui/**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser },
  },
  importBoundary(['src/components/ui/**/*.{ts,tsx,mjs}'], ['components/app', 'features', 'app', 'auth', 'pages']),
  importBoundary(['src/components/app/**/*.{ts,tsx,mjs}'], ['features', 'app']),
  importBoundary(['src/{auth,pages}/**/*.{ts,tsx,mjs}'], ['features', 'app']),
  importBoundary(['src/features/admin/**/*.{ts,tsx,mjs}'], ['features/crm', 'features/settings', 'app'], ['crm', 'settings']),
  importBoundary(['src/features/settings/**/*.{ts,tsx,mjs}'], [crmPages, 'app'], ['crm/pages']),
  importBoundary(['src/features/crm/**/*.{ts,tsx,mjs}'], crmRestricted, ['admin', 'settings']),
  // A file's last no-restricted-imports rule wins, so include every CRM restriction here too.
  {
    ...importBoundary(['src/features/crm/**/*.{ts,tsx,mjs}'], [...crmRestricted, crmPages], ['admin', 'settings', 'pages']),
    ignores: ['src/features/crm/pages/**'],
  },
  importBoundary(['src/app/AppLayout.tsx', 'src/app/shell/**/*.{ts,tsx,mjs}'], [crmPages, 'features/settings'], ['crm/pages', 'settings']),
])
