import React, { useEffect, useRef } from 'react'
import './clinicPapers.css'

/** A box to sign in with a finger, a pen or the mouse. Gives a PNG, or '' while nothing is drawn. */
const SignaturePad: React.FC<{ label: string; clearLabel: string; onChange: (png: string) => void }> = ({ label, clearLabel, onChange }) => {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)

  // the drawing surface matches the size on screen, or the line would appear beside the finger
  useEffect(() => { const c = ref.current; if (c) { c.width = c.clientWidth || 320; c.height = c.clientHeight || 160 } }, [])
  const at = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const }
  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = ref.current?.getContext('2d'); if (!g) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drawing.current = true
    g.lineWidth = 2.5; g.lineCap = 'round'; g.strokeStyle = '#111827'
    const [x, y] = at(e); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 0.1, y); g.stroke()
  }
  const move = (e: React.PointerEvent) => { if (!drawing.current) return; const g = ref.current!.getContext('2d')!; const [x, y] = at(e); g.lineTo(x, y); g.stroke() }
  const end = () => { if (!drawing.current) return; drawing.current = false; onChange(ref.current!.toDataURL('image/png')) }
  const clear = () => { const c = ref.current!; c.getContext('2d')?.clearRect(0, 0, c.width, c.height); onChange('') }
  return (
    <div>
      <canvas ref={ref} className="cp-sign" role="img" aria-label={label} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
      <button type="button" className="cd-more" onClick={clear}>{clearLabel}</button>
    </div>
  )
}

export default SignaturePad
