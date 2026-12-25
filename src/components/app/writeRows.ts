export interface WriteRowsResult<T> {
  saved: T[]
  failed: T[]
  /** The first failure, for the summary; null when every row saved. */
  firstError: unknown
}

/**
 * Write many rows, at most `concurrency` at a time. A failed row never stops
 * the others: it is returned in `failed` so the caller can report one summary.
 */
export async function writeRows<T>(
  targets: readonly T[],
  write: (row: T) => void | Promise<void>,
  { concurrency, onProgress }: { concurrency: number; onProgress?: (done: number, total: number) => void },
): Promise<WriteRowsResult<T>> {
  const result: WriteRowsResult<T> = { saved: [], failed: [], firstError: null }
  // One shared queue: each worker takes the next row nobody has taken.
  const queue = targets.values()
  let done = 0
  async function worker() {
    for (const row of queue) {
      try {
        await write(row)
        result.saved.push(row)
      } catch (error) {
        result.failed.push(row)
        result.firstError ??= error
      }
      onProgress?.(++done, targets.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, worker))
  return result
}
