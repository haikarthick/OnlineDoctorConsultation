/** An ID search ignores the spaces and dashes people add: "4821 9375" finds 4821-9375. */
export function matchesAnimalId(uniqueId: string | null | undefined, term: string): boolean {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const t = plain(term)
  return t ? plain(uniqueId || '').includes(t) : true
}
