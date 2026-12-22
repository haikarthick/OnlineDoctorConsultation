/** One cell of a file for a spreadsheet: quoted, and never read as a formula when a name starts with = + - or @. */
export const csvCell = (v: unknown): string => {
  const s = String(v ?? '')
  return `"${(/^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s).replace(/"/g, '""')}"`
}

export function downloadCsv(name: string, head: string[], rows: unknown[][]): void {
  const csv = [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }))
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  URL.revokeObjectURL(url)
}
