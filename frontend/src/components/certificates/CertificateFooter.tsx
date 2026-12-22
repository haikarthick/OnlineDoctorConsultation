import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import type { CertificatePrintData, CertificateTemplate } from './certificatePrintShared'

interface Props {
  cert: CertificatePrintData
  tpl: CertificateTemplate
  vetName: string
  t: TFunction
  formatDate: (d: string) => string
}

/** The check link a buyer or a border post opens (GR-14): the number and the random check code, so nobody can walk the numbers. */
export function certificateCheckUrl(cert: Pick<CertificatePrintData, 'certificateNumber' | 'verifyCode'>): string | null {
  if (!cert.verifyCode) return null
  return `${window.location.origin}/verify/${encodeURIComponent(cert.certificateNumber)}?c=${encodeURIComponent(cert.verifyCode)}`
}

export default function CertificateFooter({ cert, tpl, vetName, t, formatDate }: Props) {
  const checkUrl = cert.status === 'active' ? certificateCheckUrl(cert) : null
  const [qr, setQr] = useState('')
  useEffect(() => {
    let live = true
    if (checkUrl) import('qrcode').then(m => m.toDataURL(checkUrl, { width: 200, margin: 1 })).then(u => { if (live) setQr(u) }).catch(() => { /* the link is printed anyway */ })
    return () => { live = false }
  }, [checkUrl])
  return (
    <>
      {/* ── Validity + Signature footer ── */}
      <div className="cert-footer-row">
        <div className="cert-validity-block">
          <p className="cert-validity-label">{t('certificatePrint.validUntil')}:</p>
          <p className="cert-validity-date">
            {cert.validUntil ? formatDate(cert.validUntil) : t('certificatePrint.noExpiry')}
          </p>
        </div>
        <div className="cert-signature-block">
          <div className="cert-signature-line" />
          <p className="cert-signature-name">Dr. {vetName}</p>
          {cert.vetLicenseNumber && (
            <p className="cert-signature-sub">{t('certificatePrint.regNo')}: {cert.vetLicenseNumber}</p>
          )}
          {cert.vetSpecializations && cert.vetSpecializations.length > 0 && (
            <p className="cert-signature-sub">{cert.vetSpecializations[0]}</p>
          )}
          <p className="cert-signature-sub cert-signature-sub-small">
            {tpl.clinicName}
          </p>
        </div>
      </div>

      {/* ── Document footer ── */}
      <div className="cert-doc-footer">
        <p className="cert-footer-disclaimer">{tpl.footerText}</p>
        <p className="cert-footer-cert-id">
          {t('certificatePrint.certNo')}: {cert.certificateNumber}<br />
          {t('certificatePrint.generated')}: {formatDate(new Date().toISOString())}
        </p>
      </div>
      {checkUrl && (
        <div className="cert-check">
          {qr && <img className="cert-check-qr" src={qr} alt={t('certificatePrint.checkQrAlt')} />}
          <p className="cert-check-text">
            {t('certificatePrint.checkHint')}<br />
            <span className="cert-check-url">{checkUrl}</span><br />
            {t('certificatePrint.checkCode')}: <strong>{cert.verifyCode}</strong>
          </p>
        </div>
      )}
    </>
  )
}
