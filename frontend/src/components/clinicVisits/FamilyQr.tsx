import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The family's waytovet number as a QR on the receipt (VPR-046): at the next visit the desk scans it instead of typing
 * the number. It holds only the number already printed next to it, nothing else.
 */
const FamilyQr: React.FC<{ number: string }> = ({ number }) => {
  const { t } = useTranslation()
  const [src, setSrc] = useState('')
  useEffect(() => {
    let live = true
    import('qrcode').then(m => m.toDataURL(number, { width: 240, margin: 1 })).then(u => { if (live) setSrc(u) }).catch(() => { /* the number is printed anyway */ })
    return () => { live = false }
  }, [number])
  if (!src) return null
  return (
    <figure className="cv-family-qr">
      <img src={src} alt={t('clinicVisits.familyQrAlt', { number })} width={96} height={96} />
      <figcaption>{t('clinicVisits.familyQr')}</figcaption>
    </figure>
  )
}

export default FamilyQr
