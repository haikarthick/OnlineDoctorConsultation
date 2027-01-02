import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The family's waytovet number as a QR on the receipt (VPR-046): at the next visit the desk scans it instead of typing
 * the number. It holds only the number already printed next to it, nothing else. A family with no phone (VPR-052) gets the
 * animal's ID card number instead, which the desk search finds the same way.
 */
const FamilyQr: React.FC<{ number: string; kind?: 'family' | 'animal' }> = ({ number, kind = 'family' }) => {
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
      <img src={src} alt={kind === 'animal' ? t('clinicVisits.animalQrAlt', { number }) : t('clinicVisits.familyQrAlt', { number })} width={96} height={96} />
      <figcaption>{kind === 'animal' ? t('clinicVisits.animalQr', { number }) : t('clinicVisits.familyQr')}</figcaption>
    </figure>
  )
}

export default FamilyQr
