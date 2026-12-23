import React, { useCallback, useEffect, useState } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { BottomSheet } from '../mobile/BottomSheet'
import { BatchPublicCard, type PublicBatch } from './BatchPublicCard'
import { PlacePicker } from '../places/PlacePicker'
import { useFormErrors, isBlank, type FormSchema, type Rule } from '../../forms'
import './batchShare.css'

interface Share { published: boolean; code: string | null; blocked: string | null; needsDistrict: boolean; district: string | null; mayPublish: boolean; preview: PublicBatch }

const linkFor = (code: string) => `${window.location.origin}/b/${code}`

/** "Share with buyer" (J1.2): see what the buyer will see, publish, then print the code or send the link, or stop. */
export const ShareBatchSheet: React.FC<{ batchId: string | null; onClose: () => void; onChanged: () => void }> = ({ batchId, onClose, onChanged }) => {
  const { t } = useTranslation()
  const [share, setShare] = useState<Share | null>(null)
  const [district, setDistrict] = useState('')
  const [place, setPlace] = useState<{ stateCode: number | null; districtCode: number | null }>({ stateCode: null, districtCode: null })
  const needsDistrict = !!share?.needsDistrict
  const needState: Rule = v => (!needsDistrict || !isBlank(v) ? null : { key: 'forms.choose', params: { field: t('places.state') } })
  const needDistrictRule: Rule = v => (!needsDistrict || !isBlank(v) ? null : { key: 'forms.choose', params: { field: t('places.district') } })
  const placeSchema: FormSchema = {
    stateCode: { label: t('places.state'), id: 'share-place-state', rules: [needState] },
    districtCode: { label: t('places.district'), id: 'share-place-district', rules: [needDistrictRule] },
  }
  const placeForm = useFormErrors(placeSchema, { stateCode: place.stateCode ?? '', districtCode: place.districtCode ?? '' })
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const take = useCallback((data: Share) => { setShare(data); setDistrict(data.district || '') }, [])

  useEffect(() => {
    setShare(null); setError(''); setCopied(false); setQr('')
    if (!batchId) return
    let active = true
    apiService.getBatchShare(batchId)
      .then((res: any) => { if (active && res?.data) take(res.data) })
      .catch((err: unknown) => { if (active) setError(userMessage(err, 'supplyChain.share.failed')) })
    return () => { active = false }
  }, [batchId, take])

  useEffect(() => {
    if (!share?.code) { setQr(''); return }
    let active = true
    // Loaded only when a code is actually shown.
    import('qrcode').then(m => m.toDataURL(linkFor(share.code!), { width: 480, margin: 2 }))
      .then(url => { if (active) setQr(url) }).catch(() => { if (active) setQr('') })
    return () => { active = false }
  }, [share?.code])

  const act = async (call: () => Promise<any>) => {
    setBusy(true); setError('')
    try {
      const res = await call()
      take(res.data)
      onChanged()
    } catch (err) { setError(userMessage(err, 'supplyChain.share.failed')) } finally { setBusy(false) }
  }

  const send = async () => {
    const url = linkFor(share!.code!)
    try {
      if (typeof (navigator as any).share === 'function') await (navigator as any).share({ url })
      else { await navigator.clipboard.writeText(url); setCopied(true) }
    } catch { /* closing the share sheet is not a failure; the link stays on screen */ }
  }

  return (
    <BottomSheet open={!!batchId} title={t('supplyChain.share.title')} onClose={onClose}>
      <div className="record-sheet">
        {error && <div className="record-sheet-error" role="alert">{error}</div>}
        {!share && !error && <p className="record-sheet-text" role="status">{t('recordActions.loading')}</p>}
        {share && (
          <>
            {share.published && share.code ? (
              <>
                <p className="record-sheet-text">{t('supplyChain.share.isShared')}</p>
                {share.blocked && <p className="batch-share-blocked" role="status">{t('supplyChain.share.hidden')}</p>}
                {qr && <img className="batch-share-qr" src={qr} alt={t('supplyChain.share.qrAlt')} />}
                <p className="batch-share-link">{linkFor(share.code)}</p>
                <div className="record-sheet-actions">
                  {qr && <a className="btn btn-secondary" href={qr} download={`${share.preview.batchNumber}.png`}>{t('supplyChain.share.saveQr')}</a>}
                  {qr && <button type="button" className="btn btn-secondary" onClick={() => window.print()}>🖨️ {t('supplyChain.share.printQr')}</button>}
                  <button type="button" className="btn btn-primary" onClick={() => { void send() }} {...viewOnlyLock()}>{t('supplyChain.share.sendLink')}</button>
                </div>
                {/* Only this label is printed (batchShare.css). */}
                {qr && createPortal(
                  <div id="batch-print-root">
                    <img className="batch-print-qr" src={qr} alt="" />
                    <p><strong>{share.preview.batchNumber}</strong></p>
                    <p>{linkFor(share.code)}</p>
                  </div>, document.body)}
                {copied && <p className="record-sheet-text" role="status">{t('supplyChain.share.copied')}</p>}
              </>
            ) : (
              <p className="record-sheet-text">{t('supplyChain.share.previewHelp')}</p>
            )}
            {share.blocked && <p className="batch-share-blocked" role="status">{t(`serverMessages.${share.blocked}`)}</p>}
            <div className="batch-share-preview"><BatchPublicCard batch={{ ...share.preview, district: district || share.preview.district }} /></div>
            {!share.mayPublish && <p className="record-sheet-text">{t('serverMessages.TRC_PUBLISH_ROLE')}</p>}
            {share.mayPublish && !share.published && !share.blocked && (share.needsDistrict ? (
              <div className="batch-share-district">
                <span>{t('supplyChain.share.district')}</span>
                <PlacePicker idPrefix="share-place" required form={placeForm} stateCode={place.stateCode} districtCode={place.districtCode}
                  onChange={p => { setPlace({ stateCode: p.stateCode, districtCode: p.districtCode }); setDistrict(p.district) }} />
                <small>{t('supplyChain.share.districtSavedToFarm')}</small>
              </div>
            ) : (
              <p className="record-sheet-text">{t('supplyChain.share.districtFromFarm', { district: share.district })}</p>
            ))}
            <div className="record-sheet-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.close')}</button>
              {share.mayPublish && share.published && (
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { void act(() => apiService.stopBatchShare(batchId!)) }} {...viewOnlyLock()}>{t('supplyChain.share.stop')}</button>
              )}
              {share.mayPublish && !share.published && !share.blocked && (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { if (!placeForm.validate()) return; void act(() => apiService.publishBatchShare(batchId!, share.needsDistrict ? place : undefined)) }} {...viewOnlyLock()}>{t('supplyChain.share.publish')}</button>
              )}
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  )
}
