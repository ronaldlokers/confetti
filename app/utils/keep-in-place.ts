/** `fresh` rows, but the rows named in `kept` stay where they were in `shown`, also when `fresh` no longer has them. */
export function keepInPlace<T extends { key: string }>(shown: T[], fresh: T[], kept: Set<string>): T[] {
  const rows = fresh.filter(row => !kept.has(row.key))
  shown.forEach((row, index) => {
    if (kept.has(row.key)) rows.splice(index, 0, fresh.find(item => item.key === row.key) ?? row)
  })
  return rows
}
