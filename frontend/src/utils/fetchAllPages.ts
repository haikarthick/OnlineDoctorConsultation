/**
 * Reads a list page by page until the server has no more (U10/U25/U29): a person with more than one page of bookings,
 * payments or prescriptions sees all of them, not only the first 50 or 100. Stops at `max` rows, and stops early when a
 * page adds nothing new, so an endpoint that ignores `offset` can never loop or show a row twice.
 */
export async function fetchAllPages<T extends { id?: string }>(
  fetchPage: (limit: number, offset: number) => Promise<T[]>,
  pageSize = 100,
  max = 1000,
): Promise<T[]> {
  const seen = new Set<string>()
  const all: T[] = []
  for (let offset = 0; offset < max; offset += pageSize) {
    const page = await fetchPage(pageSize, offset)
    let added = 0
    for (const row of page) {
      const key = row?.id ? String(row.id) : ''
      if (key && seen.has(key)) continue
      if (key) seen.add(key)
      all.push(row); added++
    }
    if (page.length < pageSize || added === 0) break
  }
  return all
}
