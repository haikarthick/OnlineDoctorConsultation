import type { ReportableDisease } from '../services/api/modules/farmData'

const words = (s: string) => ` ${s.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).join(' ')} `

/** The first listed disease named as whole words in the text, unless the writer rules it out ("no rabies", "not FMD"). */
export function findReportable(text: string, diseases: ReportableDisease[]): ReportableDisease | undefined {
  const said = words(text)
  return diseases.find(d => [d.name, ...d.otherNames].some(n => {
    const term = words(n)
    return term.trim() !== '' && said.includes(term) && !['no', 'not', 'without'].some(neg => said.includes(` ${neg}${term}`))
  }))
}
