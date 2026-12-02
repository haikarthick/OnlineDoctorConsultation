/**
 * Reads CSV text the way spreadsheets write it: values may be wrapped in double quotes, a quoted value may contain commas,
 * line breaks and doubled quotes (""), and lines may end in \n or \r\n. Returns the rows as objects keyed by the header
 * row. Blank lines are skipped. Splitting on every comma (what this replaced) cut "Black, White" in two and shifted every
 * column after it.
 */
export function parseCsvRows(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const records: string[][] = []
  let field = ''
  let record: string[] = []
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else inQuotes = false
      } else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') { record.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      record.push(field); field = ''
      if (record.some(v => v.trim() !== '')) records.push(record)
      record = []
    } else field += c
  }
  record.push(field)
  if (record.some(v => v.trim() !== '')) records.push(record)
  if (records.length === 0) return { headers: [], rows: [] }
  const headers = records[0].map(h => h.trim())
  const rows = records.slice(1).map(values => headers.reduce((obj: Record<string, string>, h, i) => { obj[h] = (values[i] ?? '').trim(); return obj }, {}))
  return { headers, rows }
}
