import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supportedLanguages } from '../../i18n'
import { WayToVetLogo } from '../WayToVetLogo'
import type { PublicHome } from '../../services/api/modules/homePage'

/** The language picker: a real <select>, so it works with a keyboard, a screen reader and the phone's own picker. */
export function LanguagePicker({ id }: { id: string }) {
  const { t, i18n } = useTranslation()
  const current = supportedLanguages.some(l => l.code === i18n.language) ? i18n.language : 'en'
  return (
    <label className="hp-lang" htmlFor={id}>
      <span className="hp-sr">{t('home.nav.language')}</span>
      <span aria-hidden="true">🌐</span>
      <select id={id} value={current} onChange={e => i18n.changeLanguage(e.target.value)}>
        {supportedLanguages.map(l => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
      </select>
    </label>
  )
}

/** Skip link, top bar and the phone menu. Every entry is a real link (crawlable, opens in a new tab, works without script). */
export function HomeHeader({ home }: { home: PublicHome }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus() } }
    document.addEventListener('keydown', onKey)
    menuRef.current?.querySelector<HTMLElement>('a, select, button')?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const links = [
    { to: home.features.publicPages ? '/vets' : '/find-doctor', label: t('home.nav.findVet') },
    { to: '/browse-marketplace', label: t('home.nav.buySell') },
    { to: '#farms', label: t('home.nav.farms') },
    { to: '#vets', label: t('home.nav.vets') },
    { to: '#hospitals', label: t('home.nav.hospitals') },
    { to: '/verify', label: t('home.nav.verify') },
  ]
  const item = (l: { to: string; label: string }) => l.to.startsWith('#')
    ? <a key={l.to} href={l.to} onClick={() => setOpen(false)}>{l.label}</a>
    : <Link key={l.to} to={l.to} onClick={() => setOpen(false)}>{l.label}</Link>

  return (
    <header className="hp-header">
      <a className="hp-skip" href="#hp-main">{t('home.nav.skip')}</a>
      <div className="hp-bar hp-wrap">
        <Link to="/" className="hp-brand" aria-label={home.brand.name}>
          <WayToVetLogo size={30} variant="full" title={home.brand.name} />
        </Link>
        <nav className="hp-nav" aria-label={t('home.nav.main')}>{links.map(item)}</nav>
        <div className="hp-bar-end">
          <LanguagePicker id="hp-lang-top" />
          <Link className="hp-btn hp-btn-ghost hp-hide-sm" to="/login">{t('home.nav.signIn')}</Link>
          <Link className="hp-btn hp-btn-primary" to="/register">{t('home.nav.signUp')}</Link>
          <button ref={buttonRef} type="button" className="hp-menu-btn" aria-expanded={open} aria-controls="hp-menu"
            onClick={() => setOpen(o => !o)}>
            <span aria-hidden="true">{open ? '✕' : '☰'}</span>
            <span className="hp-sr">{open ? t('home.nav.closeMenu') : t('home.nav.menu')}</span>
          </button>
        </div>
      </div>
      {open && (
        <div id="hp-menu" ref={menuRef} className="hp-menu">
          <nav aria-label={t('home.nav.menu')}>{links.map(item)}</nav>
          <Link className="hp-btn hp-btn-ghost" to="/login" onClick={() => setOpen(false)}>{t('home.nav.signIn')}</Link>
        </div>
      )}
    </header>
  )
}
