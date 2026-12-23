import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useSettings } from '../../context/SettingsContext'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, ticked, type FormSchema } from '../../forms'
import './Practice.css'

/**
 * VPR-118: a clinic changes hands. The owner makes a one-time code and gives it to the vet taking over; that vet types it here on their own
 * account. The clinic keeps its records, plan, team and page; only the owner changes. An admin approves it first when Admin > Settings says so.
 */
interface Sale { open: { id: string; status: 'open' | 'waiting_admin'; expiresAt: string; buyer?: string } | null; adminApproval: boolean; tellFamilies: boolean }

const ClinicSaleSettings: React.FC<{ hospitalId: string; closed: boolean }> = ({ hospitalId, closed }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [sale, setSale] = useState<Sale | null>(null)
  const [code, setCode] = useState('')
  const [agree, setAgree] = useState(false)
  const [starting, setStarting] = useState(false)
  const [madeCode, setMadeCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try { setSale((await apiService.getClinicSale(hospitalId)).data) } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.sale.failed') }) }
  }, [hospitalId])
  useEffect(() => { load() }, [load])

  const startSchema: FormSchema = { agree: { label: t('clinicDesk.sale.confirm'), rules: [ticked('clinicDesk.sale.confirmNeeded')] } }
  const startForm = useFormErrors(startSchema, { agree: String(agree) })

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setNote(null)
    try { await work() } catch (err) { setNote({ kind: 'error', text: userMessage(err, 'clinicDesk.sale.failed') }) } finally { setBusy(false) }
  }
  const make = (e: React.FormEvent) => {
    e.preventDefault()
    if (!startForm.validate()) return
    run(async () => { const r = (await apiService.startClinicSale(hospitalId)).data; setMadeCode(r.code); setCode(r.code); setStarting(false); setAgree(false); await load() })
  }
  const cancel = () => run(async () => { await apiService.cancelClinicSale(hospitalId); setMadeCode(''); await load(); setNote({ kind: 'ok', text: t('clinicDesk.sale.cancelled') }) })
  const copy = async () => { try { await navigator.clipboard.writeText(code); setNote({ kind: 'ok', text: t('clinicDesk.sale.copied') }) } catch { setNote({ kind: 'ok', text: code }) } }

  return (
    <section className="module-card pl-root" aria-labelledby="pl-sale-title">
      <h3 id="pl-sale-title">{t('clinicDesk.sale.title')}</h3>
      {sale && !sale.open && !madeCode && (
        <>
          <ul className="pl-list">
            <li>{t('clinicDesk.sale.stays')}</li>
            <li>{t('clinicDesk.sale.leaves')}</li>
            {sale.tellFamilies && <li>{t('clinicDesk.sale.families')}</li>}
            {sale.adminApproval && <li>{t('clinicDesk.sale.approval')}</li>}
          </ul>
          {closed ? <p className="pl-note is-warning" role="status">{t('clinicDesk.sale.closedFirst')}</p> : !starting ? (
            <div className="pl-actions"><button type="button" className="module-btn" onClick={() => setStarting(true)} {...viewOnlyLock()}>{t('clinicDesk.sale.start')}</button></div>
          ) : (
            <form className="pl-form" onSubmit={make} noValidate>
              <FormField form={startForm} name="agree" variant="check" label={t('clinicDesk.sale.confirm')} required>
                {p => <input {...p} type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />}
              </FormField>
              <FormErrorSummary form={startForm} />
              <div className="pl-actions">
                <button type="button" className="module-btn" onClick={() => setStarting(false)}>{t('clinicDesk.sale.notNow')}</button>
                <button type="submit" className="module-btn primary" disabled={busy} {...viewOnlyLock()}>{busy ? t('clinicDesk.sale.making') : t('clinicDesk.sale.make')}</button>
              </div>
            </form>
          )}
        </>
      )}
      {madeCode && (
        <div className="pl-note" role="status">
          <p className="pl-help">{t('clinicDesk.sale.codeHow', { place: t('nav.vetHospitals') })}</p>
          <p className="pl-code" aria-label={t('clinicDesk.sale.codeLabel')}>{madeCode}</p>
          <div className="pl-actions"><button type="button" className="module-btn" onClick={copy}>{t('clinicDesk.sale.copy')}</button></div>
        </div>
      )}
      {sale?.open && (
        <>
          <p className="pl-note" role="status">
            {sale.open.status === 'waiting_admin' ? t('clinicDesk.sale.waitingAdmin', { buyer: sale.open.buyer || '' }) : t('clinicDesk.sale.waitingBuyer', { date: formatDate(sale.open.expiresAt) })}
          </p>
          <div className="pl-actions"><button type="button" className="module-btn" disabled={busy} onClick={cancel} {...viewOnlyLock()}>{t('clinicDesk.sale.cancel')}</button></div>
        </>
      )}

      {note && <p className={`pl-note${note.kind === 'error' ? ' is-error' : ''}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  )
}

export default ClinicSaleSettings
