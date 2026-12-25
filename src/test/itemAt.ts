/** The item at `index`, or a test failure that says it is missing. */
export function itemAt<T>(list: ArrayLike<T>, index: number): T {
  if (index < 0 || index >= list.length) {
    throw new Error(`Expected an item at index ${index}, but the list has ${list.length}.`)
  }
  return list[index] as T
}
