import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import './farmData.css'

type Detector = { detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>> }
type DetectorCtor = new (opts?: { formats?: string[] }) => Detector
const BAG_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code']

/** The phone can read bars with its camera (Chrome on Android); elsewhere the numbers under the bars are typed. */
export function canScanBarcodes(): boolean {
  return typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia
}

/**
 * The code on a feed bag (NUT-238/239, owner decision 2026-12-08: "learn on first scan"). One field for every screen that
 * takes a bag code: scan with the camera when the phone can, or type the numbers. `onCode` fires when a code is read or
 * the typed code is confirmed, so the screen can look the feed up.
 */
export const BarcodeField: React.FC<{
  value: string
  onChange: (code: string) => void
  onCode?: (code: string) => void
  id?: string
  label?: string
  /** Camera only: the screen already has its own field for typing (the desk search). */
  scanOnly?: boolean
}> = ({ value, onChange, onCode, id = 'bag-code', label, scanOnly = false }) => {
  const { t } = useTranslation()
  const [scanning, setScanning] = useState(false)
  const [problem, setProblem] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const stop = () => {
    streamRef.current?.getTracks().forEach(tr => tr.stop())
    streamRef.current = null
    setScanning(false)
  }
  useEffect(() => stop, [])

  useEffect(() => {
    if (!scanning) return
    let alive = true
    const Ctor = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector
    const detector = new Ctor({ formats: BAG_FORMATS })
    const run = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (!alive) { stream.getTracks().forEach(tr => tr.stop()); return }
        streamRef.current = stream
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        while (alive && streamRef.current) {
          const found = await detector.detect(video).catch(() => [])
          const code = found[0]?.rawValue?.trim()
          if (code) {
            onChange(code)
            onCode?.(code)
            stop()
            return
          }
          await new Promise(r => setTimeout(r, 250))
        }
      } catch {
        setProblem(t('barcode.cameraBlocked'))
        stop()
      }
    }
    void run()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning])

  return (
    <div className="form-group">
      {!scanOnly && <label htmlFor={id}>{label || t('barcode.label')}</label>}
      <div className="fd-scan">
        {!scanOnly && <input
          id={id}
          value={value}
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('barcode.placeholder')}
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && value.trim()) { e.preventDefault(); onCode?.(value.trim()) } }}
          onBlur={() => { if (value.trim()) onCode?.(value.trim()) }}
        />}
        {canScanBarcodes() && (
          <button type="button" className="btn btn-secondary" onClick={() => { setProblem(''); if (scanning) stop(); else setScanning(true) }}>
            {scanning ? t('barcode.stopScan') : scanOnly && label ? label : t('barcode.scan')}
          </button>
        )}
      </div>
      {scanning && <video ref={videoRef} className="fd-video" muted playsInline aria-label={t('barcode.cameraView')} />}
      {problem && <p className="fd-hint" role="status">{problem}</p>}
      {!canScanBarcodes() && !scanOnly && <p className="fd-hint">{t('barcode.typeHint')}</p>}
    </div>
  )
}

export default BarcodeField
