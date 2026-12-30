import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { isOpenHold, type WithdrawalStatus } from '../../utils/withdrawal'

/** Short date in the person's language: "12 Dec". */
export function shortDate(iso: string, lang: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(lang, { day: 'numeric', month: 'short' })
}

/**
 * "Hold back milk and eggs through 12 Dec" - shown on an animal or a herd while a treatment holds something back.
 * One answer (the withdrawal service) for every screen; renders nothing when nothing is held back. When the check itself
 * fails it says so (E24): silence would read as "safe to sell".
 */
export const WithdrawalBanner: React.FC<{ animalId?: string; groupId?: string }> = ({ animalId, groupId }) => {
  const { t, i18n } = useTranslation()
  const [s, setS] = useState<WithdrawalStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setFailed(false)
    if (!animalId && !groupId) { setS(null); return }
    const call = animalId ? apiService.animalWithdrawal(animalId) : apiService.getGroupWithdrawal(groupId as string)
    call.then((res: any) => { if (active) setS(res?.data || null) }).catch(() => { if (active) { setS(null); setFailed(true) } })
    return () => { active = false }
  }, [animalId, groupId, attempt])

  if (failed) return (
    <div className="alert alert-error wd-banner" role="alert">
      <p>{t('withdrawal.checkFailed')}</p>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(a => a + 1)}>{t('common.retry')}</button>
    </div>
  )
  if (!s || !s.active) return null
  const what = t(`withdrawal.produce.${s.produce || 'both'}`)
  const lead = (s.items || []).find(i => i.milkUntil === s.milkUntil || i.meatUntil === s.meatUntil)
  return (
    <div className="alert alert-error wd-banner" role="status">
      <strong>⚠️ {t('withdrawal.bannerTitle')}</strong>
      {s.milkUntil && <p>{isOpenHold(s.milkUntil) ? t('withdrawal.holdMilkOpen', { what }) : t('withdrawal.holdMilk', { date: shortDate(s.milkUntil, i18n.language) })}</p>}
      {s.meatUntil && <p>{t('withdrawal.holdMeat', { date: shortDate(s.meatUntil, i18n.language) })}</p>}
      {lead?.medicine && <p className="wd-hint">{t('withdrawal.because', { medicine: lead.medicine })}</p>}
      {(s.members || []).length > 0 && (
        <ul className="wd-list">
          {(s.members || []).map(m => (
            <li key={m.animalId} className="wd-hint">{t('withdrawal.memberLine', { name: m.name })}{m.milkUntil ? ` · ${isOpenHold(m.milkUntil) ? t('withdrawal.milkHeldOpen', { what }) : t('withdrawal.milkThrough', { date: shortDate(m.milkUntil, i18n.language) })}` : ''}{m.meatUntil ? ` · ${t('withdrawal.meatThrough', { date: shortDate(m.meatUntil, i18n.language) })}` : ''}</li>
          ))}
        </ul>
      )}
      <p className="wd-next">{t(groupId ? 'withdrawal.nextStepGroup' : 'withdrawal.nextStep')}</p>
    </div>
  )
}

export default WithdrawalBanner
