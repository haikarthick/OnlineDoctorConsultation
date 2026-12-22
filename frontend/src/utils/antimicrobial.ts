import { useEffect, useState } from 'react'
import apiService from '../services/api'
import type { Antimicrobial } from '../services/api/modules/farmData'

/** Whole words, as the server matches them (backend services/nutrition/engine/rules.ts matchesUnsafe): "Inj. Enrofloxacin 10%" is enrofloxacin. */
function matches(text: string, terms: string[]): boolean {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean)
  const phrase = ` ${words.join(' ')} `
  return terms.some(term => {
    const n = term.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).join(' ')
    if (n.length < 2) return false
    if (n.includes(' ')) return phrase.includes(` ${n} `) || phrase.includes(` ${n}s `)
    return words.some(w => w === n || w === `${n}s` || w === `${n}es`)
  })
}

export function classifyMedicine(name: string, list: Antimicrobial[]): Antimicrobial | undefined {
  if (!name || name.trim().length < 3) return undefined
  return list.find(a => a.isActive !== false && matches(name, [a.name, ...a.otherNames]))
}

let cache: Promise<Antimicrobial[]> | null = null
/** The admin's antibiotic list, read once per page load. Without it nothing is shown; the prescription works as before. */
export function useAntimicrobials(): Antimicrobial[] {
  const [list, setList] = useState<Antimicrobial[]>([])
  useEffect(() => {
    let live = true
    if (!cache) cache = apiService.getAntimicrobials().catch(() => { cache = null; return [] })
    cache.then(l => { if (live) setList(Array.isArray(l) ? l : []) })
    return () => { live = false }
  }, [])
  return list
}
