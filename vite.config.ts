import path from "path"
import { execSync } from "child_process"
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { assertBrowserKey } from './src/lib/supabaseKey.ts'

// Capture the current commit (short hash + committer date) at build time so the
// running app can show exactly which build it is. Falls back gracefully if git
// is unavailable (e.g. a source tarball build).
function git(args: string): string {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

// CI (the Docker build) has no .git in context — it's dockerignored — so the
// workflow passes COMMIT_HASH/COMMIT_DATE as build args. Prefer those; fall
// back to reading git directly for local builds.
const commitHash = process.env.COMMIT_HASH || git('rev-parse --short HEAD')
const commitDate = process.env.COMMIT_DATE || git('log -1 --format=%cI') // ISO 8601 with offset

// The label goes into index.html, never into the code (`define`): a commit number
// inside a bundle renames that file and every file importing it on each release,
// so browsers re-download an unchanged app (issue #121). Read by
// src/components/app/buildLabel.ts; guarded by scripts/check-build-file-names.mjs.
function buildLabelMeta(): Plugin {
  return {
    name: 'build-label-meta',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { name: 'build-commit', content: commitHash }, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'build-date', content: commitDate }, injectTo: 'head' },
    ],
  }
}

// Every VITE_* value is published with the website, so refuse a Supabase server key
// in any of them before anything is built (#127).
function refuseServerKeys(): Plugin {
  return {
    name: 'refuse-server-keys',
    configResolved: ({ env }) => {
      for (const [name, value] of Object.entries(env)) {
        if (typeof value === 'string') assertBrowserKey(name, value)
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), buildLabelMeta(), refuseServerKeys()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
