import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useMasterData } from '../../context/MasterDataContext'
import { userMessage } from '../../utils/userMessage'
import { useFormErrors, FormField, FormErrorSummary, required, type FormSchema } from '../../forms'
import { PublicTopBar, usePageMeta } from './publicShared'

/**
 * The public certificate check, /verify and /verify/<number>?c=<code> (GR-14, VPR-172). Anyone holding the paper - a buyer, a
 * transporter, a check post - confirms it with the number and the check code printed on it. Facts only: valid, revoked or
 * expired, kind, dates, the vet and registration, the practice, the animal's species and ID. No owner, no findings.
 */
interface Checked {
  number: string; state: 'valid' | 'revoked' | 'expired'; type: string; issuedAt?: string | null; validUntil?: string | null
  vet: { name: string | null; registration: string | null; council: string | null }
  practice: { name: string | null; city: string | null }
  animal: { species: string | null; id: string | null }
}

const VerifyCertificate: React.FC = () => {
  const { number: pathNumber = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()
  const [number, setNumber] = useState(pathNumber)
  const [code, setCode] = useState(params.get('c') || '')
  const [result, setResult] = useState<Checked | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  usePageMeta(t('publicPages.verify.title'), t('publicPages.verify.hint'), null)

  const schema: FormSchema = {
    number: { label: t('publicPages.verify.number'), rules: [required(t('publicPages.verify.number'))] },
    code: { label: t('publicPages.verify.code'), rules: [required(t('publicPages.verify.code'))] },
  }
  const form = useFormErrors(schema, { number, code })

  const check = useCallback(async (n: string, c: string) => {
    setBusy(true); setProblem(''); setResult(null)
    try {
      const res = await apiService.checkCertificate(n.trim(), c.trim())
      setResult(res.data as Checked)
    } catch (err) {
      setProblem(userMessage(err, 'publicPages.verify.failed'))
    } finally { setBusy(false) }
  }, [])

  // opened from the QR: the number and code are in the address, so the answer shows at once
  useEffect(() => { if (pathNumber && params.get('c')) check(pathNumber, params.get('c') || '') }, [pathNumber, params, check])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.validate()) return
    // the address carries the number and code (shareable); a change of address runs the check, the same address checks again here
    if (pathNumber === number.trim() && params.get('c') === code.trim()) check(number, code)
    else navigate(`/verify/${encodeURIComponent(number.trim())}?c=${encodeURIComponent(code.trim())}`, { replace: true })
  }

  const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString() : '—')

  return (
    <div className="pp-root">
      <PublicTopBar />
      <main className="pp-main">
        <section className="pp-card">
          <h1 className="pp-title">{t('publicPages.verify.title')}</h1>
          <p className="pp-sub">{t('publicPages.verify.hint')}</p>
          <form className="pp-verify-form" onSubmit={submit} noValidate>
            <FormField form={form} name="number" groupClass="module-form-group" labelClassName="module-label" label={t('publicPages.verify.number')} required>
              {p => <input {...p} className="module-input" autoComplete="off" inputMode="text" maxLength={100} placeholder="VC-2026-00001" value={number} onChange={e => setNumber(e.target.value)} />}
            </FormField>
            <FormField form={form} name="code" groupClass="module-form-group" labelClassName="module-label" label={t('publicPages.verify.code')} required>
              {p => <input {...p} className="module-input" autoComplete="off" autoCapitalize="characters" maxLength={12} value={code} onChange={e => setCode(e.target.value)} />}
            </FormField>
            <FormErrorSummary form={form} />
            <button type="submit" className="module-btn primary" disabled={busy}>{busy ? t('publicPages.verify.checking') : t('publicPages.verify.check')}</button>
          </form>
        </section>

        {problem && <section className="pp-card"><p className="pp-note is-warning" role="alert">{problem}</p></section>}

        {result && (
          <section className={`pp-card pp-verify-result is-${result.state}`} aria-live="polite">
            <p className="pp-verify-state" role="status">
              {result.state === 'valid' ? '✅' : result.state === 'revoked' ? '⛔' : '⌛'} {t(`publicPages.verify.state.${result.state}`)}
            </p>
            <dl className="pp-facts">
              <dt>{t('publicPages.verify.kind')}</dt><dd>{t(`vetCertificates.certTypes.${result.type}`, result.type)}</dd>
              <dt>{t('publicPages.verify.number')}</dt><dd>{result.number}</dd>
              <dt>{t('certificatePrint.issuedDate')}</dt><dd>{day(result.issuedAt)}</dd>
              <dt>{t('certificatePrint.validUntil')}</dt><dd>{result.validUntil ? day(result.validUntil) : t('certificatePrint.noExpiry')}</dd>
              <dt>{t('certificatePrint.issuingVet')}</dt>
              <dd>{result.vet.name ? `Dr. ${result.vet.name}` : t('publicPages.verify.vetClosed')}
                {result.vet.registration && <><br />{t('certificatePrint.regNo')}: {result.vet.registration}{result.vet.council ? ` (${result.vet.council})` : ''}</>}
              </dd>
              {result.practice.name && (<><dt>{t('publicPages.verify.practice')}</dt><dd>{[result.practice.name, result.practice.city].filter(Boolean).join(', ')}</dd></>)}
              {result.animal.species && (<><dt>{t('certificatePrint.species')}</dt><dd>{speciesLabel(result.animal.species, t)}</dd></>)}
              {result.animal.id && (<><dt>{t('publicPages.verify.animalId')}</dt><dd>{result.animal.id}</dd></>)}
            </dl>
            <p className="pp-muted">{t('publicPages.verify.privacy')}</p>
          </section>
        )}
      </main>
    </div>
  )
}

export default VerifyCertificate
