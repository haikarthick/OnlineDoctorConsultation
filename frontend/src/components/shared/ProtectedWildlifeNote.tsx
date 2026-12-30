import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiService } from '../../services/api'

/**
 * HP-038 (domain review A7): a vet or hospital may record a rescued wild animal (lawful care), but it is protected
 * wildlife: the record says the forest department must be told and that it is handed over after treatment, never
 * discharged to the finder as a pet. The names come from the server (GET /master-data/wildlife, services/WildlifeRule.ts),
 * loaded once per page load.
 */
let cache: Promise<Set<string>> | null = null
const norm = (v: string) => v.toLowerCase().replace(/[\s_-]+/g, ' ').trim()

function wildlifeNames(): Promise<Set<string>> {
  if (!cache) {
    cache = Promise.resolve()
      .then(() => apiService.get('/master-data/wildlife'))
      .then((r: any) => new Set<string>((r?.data?.data?.names || []).map((n: string) => norm(String(n)))))
      .catch(() => { cache = null; return new Set<string>() })
  }
  return cache
}

export function ProtectedWildlifeNote({ species, breed }: { species?: string | null; breed?: string | null }) {
  const { t } = useTranslation()
  const [held, setHeld] = useState(false)
  useEffect(() => {
    let live = true
    const sp = norm(species || ''), br = norm(breed || '')
    if (!sp && !br) { setHeld(false); return }
    wildlifeNames().then(names => { if (live) setHeld((!!sp && names.has(sp)) || (!!br && names.has(br))) })
    return () => { live = false }
  }, [species, breed])
  if (!held) return null
  return (
    <div className="alert-card alert-warning" role="note" data-testid="protected-wildlife-note">
      <strong>{t('animals.protectedWildlife.title')}</strong>
      <p>{t('animals.protectedWildlife.body')}</p>
    </div>
  )
}

export default ProtectedWildlifeNote
