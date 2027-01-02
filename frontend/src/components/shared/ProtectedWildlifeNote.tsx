import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiService } from '../../services/api'

/**
 * HP-038 (domain review A7): a vet or hospital may record a rescued wild animal (lawful care), but it is protected
 * wildlife: the record says the forest department must be told and that it is handed over after treatment, never
 * discharged to the finder as a pet. The names and the admin's wording come from the server (GET /master-data/wildlife,
 * services/WildlifeRule.ts and WildlifeAdminService.ts), loaded once per page load.
 */
type NoteText = { title: string | null; body: string | null }
interface Wildlife { names: Set<string>; note: Record<string, NoteText> }
let cache: Promise<Wildlife> | null = null
const norm = (v: string) => v.toLowerCase().replace(/[\s_-]+/g, ' ').trim()

/** The names and the admin's wording (Admin > Master Data > Protected wildlife), loaded once per page load. */
function wildlife(): Promise<Wildlife> {
  if (!cache) {
    cache = Promise.resolve()
      .then(() => apiService.get('/master-data/wildlife'))
      .then((r: any) => ({
        names: new Set<string>((r?.data?.data?.names || []).map((n: string) => norm(String(n)))),
        note: (r?.data?.data?.note || {}) as Record<string, NoteText>,
      }))
      .catch(() => { cache = null; return { names: new Set<string>(), note: {} } })
  }
  return cache
}

/** After the admin changes the list or the wording, the next note reads it again. */
export function forgetWildlifeNames() { cache = null }

export function ProtectedWildlifeNote({ species, breed }: { species?: string | null; breed?: string | null }) {
  const { t, i18n } = useTranslation()
  const [held, setHeld] = useState(false)
  const [note, setNote] = useState<Record<string, NoteText>>({})
  useEffect(() => {
    let live = true
    const sp = norm(species || ''), br = norm(breed || '')
    if (!sp && !br) { setHeld(false); return }
    wildlife().then(w => { if (live) { setHeld((!!sp && w.names.has(sp)) || (!!br && w.names.has(br))); setNote(w.note) } })
    return () => { live = false }
  }, [species, breed])
  if (!held) return null
  // the admin's words for this language when written, else the built-in sentence of the locale files
  const own = note[(i18n?.language || 'en').slice(0, 2)]
  return (
    <div className="alert-card alert-warning" role="note" data-testid="protected-wildlife-note">
      <strong>{own?.title || t('animals.protectedWildlife.title')}</strong>
      <p>{own?.body || t('animals.protectedWildlife.body')}</p>
    </div>
  )
}

export default ProtectedWildlifeNote
