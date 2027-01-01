// The code stays with the error: the log needs it to know which database
// messages may hold a customer's name.
export const must = (res) => { if (res.error) throw Object.assign(new Error(res.error.message), { code: res.error.code }); return res.data }

// PostgREST enforces a server-side row ceiling (db-max-rows), so a single
// .limit(100000) silently returns only the first page and the rest of the
// table is never seen. Every full-table read pages explicitly instead.
//
// Paging is keyset, not offset: reroute and applyIgnoreRules update the very
// rows their own filter selects, and each committed update shifts every later
// row up one offset, so offset paging would jump past exactly as many rows as
// the job just changed. Seeking on the last id read is immune to that and to
// concurrently ingested rows. buildQuery must return a fresh builder per call.
//
// ROW_PAGE_SIZE stays below the server ceiling so that a short page always
// means "end of table" and never "the server truncated us".
const ROW_PAGE_SIZE = 500
export async function fetchAllRows(buildQuery, { keyColumn = 'id', pageSize = ROW_PAGE_SIZE } = {}) {
  const rows = []
  let after = null
  for (;;) {
    let q = buildQuery().order(keyColumn, { ascending: true }).limit(pageSize)
    if (after !== null) q = q.gt(keyColumn, after)
    let res = await q
    // A statement timeout under transient database load is retried with backoff.
    for (let attempt = 1; res.error && /statement timeout/i.test(res.error.message) && attempt < 3; attempt++) {
      await new Promise((r) => setTimeout(r, 5000 * attempt))
      q = buildQuery().order(keyColumn, { ascending: true }).limit(pageSize)
      if (after !== null) q = q.gt(keyColumn, after)
      res = await q
    }
    const page = must(res)
    rows.push(...page)
    if (page.length < pageSize) return rows
    after = page[page.length - 1][keyColumn]
  }
}
