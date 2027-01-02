import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PublicHome } from '../../services/api/modules/homePage'
import { POLICY_LINKS, SOCIAL_NAMES } from './homeContent'
import { LanguagePicker } from './HomeHeader'

/** Company facts from the one brand record (Admin > Home page and brand), never typed into the page (HP-019). */
export function HomeFooter({ home }: { home: PublicHome }) {
  const { t } = useTranslation()
  const b = home.brand
  const social = Object.entries(b.social).filter(([, url]) => !!url)
  return (
    <footer className="hp-footer">
      <div className="hp-wrap hp-footer-grid">
        <div>
          <p className="hp-footer-name">{b.name}</p>
          <p>{t('home.footer.tagline')}</p>
          <LanguagePicker id="hp-lang-foot" />
        </div>
        <nav aria-label={t('home.footer.explore')}>
          <h2>{t('home.footer.explore')}</h2>
          <ul>
            {home.features.publicPages && <li><Link to="/vets">{t('home.nav.findVet')}</Link></li>}
            <li><Link to="/browse-marketplace">{t('home.nav.buySell')}</Link></li>
            <li><Link to="/verify">{t('home.nav.verify')}</Link></li>
            <li><Link to="/register">{t('home.nav.signUp')}</Link></li>
            <li><Link to="/login">{t('home.nav.signIn')}</Link></li>
          </ul>
        </nav>
        <nav aria-label={t('home.footer.policies')}>
          <h2>{t('home.footer.policies')}</h2>
          <ul>{POLICY_LINKS.map(p => <li key={p.key}><Link to={p.to}>{t(`home.footer.${p.key}`)}</Link></li>)}</ul>
        </nav>
        <div>
          <h2>{t('home.footer.contact')}</h2>
          <address>
            {b.email && <p><a href={`mailto:${b.email}`}>{b.email}</a></p>}
            {b.phone && <p><a href={`tel:${b.phone.replace(/[^\d+]/g, '')}`}>{b.phone}</a></p>}
            {b.grievanceName && (
              <p>{t('home.footer.grievanceOfficer')}: {b.grievanceName}{b.grievanceEmail ? <>, <a href={`mailto:${b.grievanceEmail}`}>{b.grievanceEmail}</a></> : null}</p>
            )}
          </address>
          {social.length > 0 && (
            <>
              <h2>{t('home.footer.follow')}</h2>
              <ul className="hp-social">
                {social.map(([k, url]) => <li key={k}><a href={url} target="_blank" rel="noopener noreferrer me">{SOCIAL_NAMES[k] || k}</a></li>)}
              </ul>
            </>
          )}
        </div>
      </div>
      {(b.legalName || b.cin || b.gstin || b.address) && (
        <div className="hp-wrap hp-legal">
          <p>
            {b.legalName && <span>{b.legalName}</span>}
            {b.address && <span>{b.address}</span>}
            {b.cin && <span>CIN {b.cin}</span>}
            {b.gstin && <span>GSTIN {b.gstin}</span>}
          </p>
          {b.legalName && <p>{t('home.footer.rights', { year: new Date().getFullYear(), legalName: b.legalName })}</p>}
        </div>
      )}
    </footer>
  )
}
