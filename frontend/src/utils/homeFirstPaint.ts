/**
 * HP-021: the built index.html carries a first-paint copy of the home header and hero (scripts/home-snapshot.cjs), so a
 * phone on 4G sees the home within about a second. The live page takes its place: Home removes it in a layout effect (the
 * same frame the real hero paints, so nothing jumps), main.tsx removes it at once on any other address, and after a
 * while in any case, so it can never stay over another screen.
 */
export function dropHomeFirstPaint(): void {
  if (typeof document === 'undefined') return
  document.getElementById('home-first-paint')?.remove()
  document.getElementById('home-first-paint-css')?.remove()
}
