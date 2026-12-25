// The build label comes from <meta> tags that vite.config.ts writes into
// index.html, not from constants compiled into the code: a commit number inside
// a bundle renames that file, and every file importing it, on each release
// (issue #121). The tags always describe the version this tab is running;
// /version.json describes the server, which may already be newer.

const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

function metaContent(name: string): string {
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? ''
}

/** The running build's short commit and New York date, or null when unknown. */
export function readBuildLabel(): { commit: string; date: string } | null {
  const commit = metaContent('build-commit')
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) return null
  const rawDate = metaContent('build-date')
  const date = new Date(rawDate)
  const valid = rawDate !== '' && !Number.isNaN(date.getTime())
  return { commit, date: valid ? dateFormat.format(date) : '' }
}
