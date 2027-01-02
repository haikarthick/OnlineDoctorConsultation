/**
 * Reads the frequency and dose a vet typed ("1-0-1", "BD", "twice daily", "1 tab", "½ tab", "5 ml") into three slots of the day,
 * so the receipt can show a sun, a half sun and a moon with how much to give at each (VPR-075). Anything it cannot read gives null:
 * the typed words stay on the receipt and nothing is guessed.
 */
export type Slot = 'morning' | 'noon' | 'night'
export interface DosePicture { slots: Record<Slot, number>; amount: number | null; unit: 'tablet' | 'ml' | 'drop' | 'capsule' | null }

const FRACTIONS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '1/2': 0.5, '1/4': 0.25, '3/4': 0.75 }

function times(f: string): Record<Slot, number> | null {
  const s = f.toLowerCase().replace(/\s+/g, ' ').trim()
  const grid = s.match(/^(\d(?:\.\d)?|½|¼)\s*-\s*(\d(?:\.\d)?|½|¼)\s*-\s*(\d(?:\.\d)?|½|¼)$/)
  if (grid) {
    const n = (v: string) => FRACTIONS[v] ?? Number(v)
    return { morning: n(grid[1]), noon: n(grid[2]), night: n(grid[3]) }
  }
  if (/\b(qid|four times|4 times|6 ?hourly|every 6 hours)\b/.test(s)) return null // four doses do not fit three pictures: keep the words
  if (/\b(tds|tid|thrice|three times|3 times|8 ?hourly|every 8 hours)\b/.test(s)) return { morning: 1, noon: 1, night: 1 }
  if (/\b(bd|bid|twice|two times|2 times|12 ?hourly|every 12 hours|morning and (night|evening))\b/.test(s)) return { morning: 1, noon: 0, night: 1 }
  if (/\b(hs|at night|at bedtime|night only|once at night|evening)\b/.test(s)) return { morning: 0, noon: 0, night: 1 }
  if (/\b(od|once daily|once a day|daily|every day|24 ?hourly|morning)\b/.test(s) || /^once$/.test(s)) return { morning: 1, noon: 0, night: 0 }
  return null
}

function amount(d: string): Pick<DosePicture, 'amount' | 'unit'> {
  const s = d.toLowerCase().trim()
  const m = s.match(/^(\d+(?:\.\d+)?|½|¼|¾|1\/2|1\/4|3\/4)\s*(tab(?:let)?s?|cap(?:sule)?s?|ml|drops?)\b/)
  if (!m) return { amount: null, unit: null }
  const unit = m[2].startsWith('tab') ? 'tablet' : m[2].startsWith('cap') ? 'capsule' : m[2] === 'ml' ? 'ml' : 'drop'
  return { amount: FRACTIONS[m[1]] ?? Number(m[1]), unit }
}

export function dosePicture(frequency?: string | null, dosage?: string | null): DosePicture | null {
  const slots = frequency ? times(frequency) : null
  if (!slots || !Object.values(slots).some(v => v > 0)) return null
  return { slots, ...amount(dosage || '') }
}
