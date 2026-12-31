import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

if (!process.env.SUPABASE_ACCESS_TOKEN) {
  throw new Error('Supply SUPABASE_ACCESS_TOKEN in the process environment.')
}

const generated = spawnSync('supabase', [
  'gen', 'types', 'typescript',
  '--project-id', 'qsllyeztdwjgirsysgai',
  '--schema', 'api,app,core,crm,dam,ingest,pim,plm',
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })

if (generated.error || generated.status !== 0 || !generated.stdout?.includes('export type Database = {')) {
  throw new Error('Supabase type generation failed. Check the CLI and project access.')
}

writeFileSync(new URL('../src/lib/database.types.ts', import.meta.url), generated.stdout)
