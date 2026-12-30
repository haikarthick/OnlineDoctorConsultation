import React from 'react'

/**
 * The company details are kept in one place, Admin > Home page and brand (home-page-ledger HP-030). The letterhead and
 * invoice screens show them here, read-only, with the way to change them. Same list as the server's
 * `BRAND_OWNED_KEYS` in backend/src/services/AdminOptions.ts, which refuses any other way of saving them.
 * Admin-only screens are English-only (CLAUDE.md), so no locale keys.
 */
export const BRAND_OWNED_KEYS: ReadonlySet<string> = new Set([
  'prescription.clinicName', 'cert.clinicName', 'prescription.clinicAddress', 'cert.clinicAddress',
  'prescription.clinicEmail', 'cert.clinicEmail', 'prescription.clinicPhone', 'cert.clinicPhone',
  'prescription.clinicWebsite', 'cert.clinicWebsite', 'prescription.registrationNumber', 'cert.registrationNumber',
  'tax.platformLegalName', 'tax.platformGstin',
])

export const isBrandOwnedKey = (key: string): boolean =>
  key.startsWith('brand.') || key.startsWith('home.') || BRAND_OWNED_KEYS.has(key)

interface Props {
  fields: Array<{ key: string; label: string; value: string }>
  onNavigate: (path: string) => void
}

const BrandOwnedCard: React.FC<Props> = ({ fields, onNavigate }) => (
  <section className="module-card" aria-labelledby="brand-owned-title">
    <h2 id="brand-owned-title" className="module-label">Company details</h2>
    <p>
      These are set once in Admin &gt; Home page and brand, so the home page, this letterhead and the invoices always
      show the same details. Change them there.
    </p>
    <dl>
      {fields.map(f => (
        <div key={f.key}>
          <dt><strong>{f.label}</strong></dt>
          <dd>{f.value || 'Not filled in yet: it is left off the paper.'}</dd>
        </div>
      ))}
    </dl>
    <button type="button" className="module-btn primary" onClick={() => onNavigate('/admin/home-page')}>
      Change company details
    </button>
  </section>
)

export default BrandOwnedCard
