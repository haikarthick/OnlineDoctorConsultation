import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PublicHome } from '../../services/api/modules/homePage'
import { FEATURE_GROUPS, PERSONAS, POINT_FLAGS, STAT_ORDER, STEP_FLAGS, shown, type PersonaKey } from './homeContent'

type P = { home: PublicHome }
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

export function HeroSection({ home }: P) {
  const { t } = useTranslation()
  const doors = [
    { key: 'doorVet', icon: '🩺', to: home.features.publicPages ? '/vets' : '/find-doctor' },
    { key: 'doorMarket', icon: '🛒', to: '/browse-marketplace' },
    { key: 'doorFarm', icon: '🐄', to: '/register?role=farmer' },
  ]
  return (
    <section className="hp-hero" aria-labelledby="hp-hero-title">
      <div className="hp-wrap">
        <h1 id="hp-hero-title">{t('home.hero.title')}</h1>
        <p className="hp-lead">{t('home.hero.subtitle')}</p>
        <h2 className="hp-doors-q">{t('home.hero.doors')}</h2>
        <ul className="hp-doors">
          {doors.map(d => (
            <li key={d.key}>
              <Link className="hp-door" to={d.to}>
                <span className="hp-door-icon" aria-hidden="true">{d.icon}</span>
                <span className="hp-door-text">
                  <strong>{t(`home.hero.${d.key}.title`)}</strong>
                  <span>{t(`home.hero.${d.key}.text`)}</span>
                </span>
                <span className="hp-door-go" aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="hp-hero-links">
          <Link to="/verify">{t('home.hero.verifyLink')}</Link>
          <span aria-hidden="true"> · </span>
          <span>{t('home.hero.haveAccount')} <Link to="/login">{t('home.hero.signIn')}</Link></span>
        </p>
      </div>
    </section>
  )
}

/** Real numbers only, each already past the minimum the admin set; with none, what is true without numbers. */
export function ProofBand({ home }: P) {
  const { t, i18n } = useTranslation()
  const stats = STAT_ORDER.filter(k => typeof home.stats[k] === 'number')
  const fmt = new Intl.NumberFormat(i18n.language === 'en' ? 'en-IN' : `${i18n.language}-IN`)
  return (
    <section className="hp-proof" aria-label={stats.length ? t('home.proof.statsLabel') : t('home.proof.label')}>
      <div className="hp-wrap">
        {stats.length > 0 ? (
          <dl className="hp-stats">
            {stats.map(k => (
              <div key={k} className="hp-stat"><dt>{t(`home.proof.${k}`)}</dt><dd>{fmt.format(home.stats[k]!)}</dd></div>
            ))}
          </dl>
        ) : (
          <ul className="hp-facts">
            {(['free', 'languages', 'verify', 'species'] as const).map(k => <li key={k}><span aria-hidden="true">✓</span> {t(`home.proof.${k}`)}</li>)}
          </ul>
        )}
      </div>
    </section>
  )
}

export function PersonasSection({ home }: P) {
  const { t } = useTranslation()
  return (
    <section className="hp-section" aria-labelledby="hp-personas-title">
      <div className="hp-wrap">
        <h2 id="hp-personas-title">{t('home.personas.title')}</h2>
        <p className="hp-sub">{t('home.personas.subtitle')}</p>
        <div className="hp-personas">
          {PERSONAS.filter(p => shown(home.features, p.flag)).map(p => (
            <article key={p.key} id={p.anchor} className="hp-card hp-persona">
              <h3><span aria-hidden="true">{p.icon}</span> {t(`home.personas.${p.key}.title`)}</h3>
              <p>{t(`home.personas.${p.key}.text`)}</p>
              <ul className="hp-ticks">{list(t(`home.personas.${p.key}.points`, { returnObjects: true }))
                .filter((_, i) => shown(home.features, POINT_FLAGS[p.key]?.[i])).map(x => <li key={x}>{x}</li>)}</ul>
              {p.key === 'hospital' && <p className="hp-note">{t('home.personas.hospital.pharmacy')}</p>}
              <div className="hp-card-foot">
                <Link className="hp-btn hp-btn-primary" to={p.to}>{t(`home.personas.${p.key}.cta`)}</Link>
                {p.key === 'groom' && <Link className="hp-btn hp-btn-ghost" to="/register?role=groomer">{t('home.personas.groom.ctaProvider')}</Link>}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

export function ToolsSection({ home }: P) {
  const { t } = useTranslation()
  const tools = [
    ...(home.features.publicPages ? [{ key: 'vets', icon: '📍', to: '/vets' }] : []),
    { key: 'market', icon: '🛒', to: '/browse-marketplace' },
    { key: 'verify', icon: '✅', to: '/verify' },
  ]
  return (
    <section className="hp-section hp-tint" aria-labelledby="hp-tools-title">
      <div className="hp-wrap">
        <h2 id="hp-tools-title">{t('home.tools.title')}</h2>
        <p className="hp-sub">{t('home.tools.subtitle')}</p>
        <div className="hp-tools">
          {tools.map(x => (
            <div key={x.key} className="hp-card hp-tool">
              <h3><span aria-hidden="true">{x.icon}</span> {t(`home.tools.${x.key}.title`)}</h3>
              <p>{t(`home.tools.${x.key}.text`)}</p>
              <Link className="hp-link" to={x.to}>{t(`home.tools.${x.key}.cta`)} <span aria-hidden="true">→</span></Link>
            </div>
          ))}
          <div className="hp-card hp-tool">
            <h3><span aria-hidden="true">🔎</span> {t('home.tools.trace.title')}</h3>
            <p>{t('home.tools.trace.text')}</p>
          </div>
        </div>
      </div>
    </section>
  )
}

export function FeatureDirectory({ home }: P) {
  const { t } = useTranslation()
  return (
    <section className="hp-section" aria-labelledby="hp-features-title">
      <div className="hp-wrap">
        <h2 id="hp-features-title">{t('home.features.title')}</h2>
        <p className="hp-sub">{t('home.features.subtitle')}</p>
        <div className="hp-dir">
          {FEATURE_GROUPS.map(g => (
            <div key={g.key} className="hp-dir-group">
              <h3>{t(`home.features.groups.${g.key}`)}</h3>
              <ul>{g.items.filter(i => shown(home.features, i.flag)).map(i => <li key={i.key}>{t(`home.features.items.${i.key}`)}</li>)}</ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

const HOW_TABS: PersonaKey[] = ['pet', 'farm', 'vet', 'hospital']
export function HowItWorks({ home }: P) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<PersonaKey>('pet')
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!n) return
    const next = HOW_TABS[(i + n + HOW_TABS.length) % HOW_TABS.length]
    setTab(next)
    document.getElementById(`hp-how-tab-${next}`)?.focus()
  }
  return (
    <section className="hp-section hp-tint" aria-labelledby="hp-how-title">
      <div className="hp-wrap">
        <h2 id="hp-how-title">{t('home.how.title')}</h2>
        <div className="hp-tabs" role="tablist" aria-labelledby="hp-how-title">
          {HOW_TABS.map((k, i) => (
            <button key={k} id={`hp-how-tab-${k}`} type="button" role="tab" aria-selected={tab === k} aria-controls="hp-how-panel"
              tabIndex={tab === k ? 0 : -1} className="hp-tab" onClick={() => setTab(k)} onKeyDown={e => onKey(e, i)}>
              {t(`home.how.tabs.${k}`)}
            </button>
          ))}
        </div>
        <ol id="hp-how-panel" role="tabpanel" aria-labelledby={`hp-how-tab-${tab}`} className="hp-steps">
          {list(t(`home.how.${tab}`, { returnObjects: true })).filter((_, i) => shown(home.features, STEP_FLAGS[tab]?.[i])).map((s, i) => (
            <li key={s}><span className="hp-step-n" aria-hidden="true">{i + 1}</span><span>{s}</span></li>
          ))}
        </ol>
      </div>
    </section>
  )
}

export function TrustSection({ home }: P) {
  const { t } = useTranslation()
  const b = home.brand
  const items = ['vets', 'records', 'certs'] as const
  return (
    <section className="hp-section" aria-labelledby="hp-trust-title">
      <div className="hp-wrap">
        <h2 id="hp-trust-title">{t('home.trust.title')}</h2>
        <div className="hp-trust">
          {items.map(k => (
            <div key={k} className="hp-card"><h3>{t(`home.trust.${k}.title`)}</h3><p>{t(`home.trust.${k}.text`)}</p></div>
          ))}
          {b.legalName && b.cin && (
            <div className="hp-card"><h3>{t('home.trust.company.title')}</h3>
              <p>{t('home.trust.company.text', { legalName: b.legalName, city: b.city || b.state, cin: b.cin })}</p></div>
          )}
        </div>
      </div>
    </section>
  )
}

/** Hidden unless the admin published real testimonials with the person's consent (the server sends only those). */
export function TestimonialsSection({ home }: P) {
  const { t } = useTranslation()
  if (!home.testimonials.length) return null
  return (
    <section className="hp-section hp-tint" aria-labelledby="hp-quotes-title">
      <div className="hp-wrap">
        <h2 id="hp-quotes-title">{t('home.testimonials.title')}</h2>
        <div className="hp-quotes">
          {home.testimonials.map(q => (
            <figure key={q.id} className="hp-card hp-quote">
              <blockquote lang={q.language}>“{q.quote}”</blockquote>
              <figcaption><strong>{q.personName}</strong>{q.personRole ? `, ${q.personRole}` : ''}{q.place ? `, ${q.place}` : ''}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  )
}

// An answer only mentions grooming prices or clinic plans while that part of the app is switched on (HP-033).
const FAQ_EXTRAS = [['grooming', 'grooming'], ['practice', 'practice']] as const

export function FaqSection({ home }: P) {
  const { t } = useTranslation()
  const items = t('home.faq.items', { returnObjects: true }) as Array<{ q: string; a: string; grooming?: string; practice?: string }>
  return (
    <section className="hp-section" aria-labelledby="hp-faq-title">
      <div className="hp-wrap hp-narrow">
        <h2 id="hp-faq-title">{t('home.faq.title')}</h2>
        {(Array.isArray(items) ? items : []).map(f => (
          <details key={f.q} className="hp-faq"><summary>{f.q}</summary>
            <p>{[f.a, ...FAQ_EXTRAS.filter(([field, flag]) => f[field] && home.features[flag]).map(([field]) => f[field])].join(' ')}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

export function ClosingSection() {
  const { t } = useTranslation()
  return (
    <section className="hp-closing" aria-labelledby="hp-closing-title">
      <div className="hp-wrap">
        <h2 id="hp-closing-title">{t('home.closing.title')}</h2>
        <p>{t('home.closing.text')}</p>
        <div className="hp-closing-ctas">
          <Link className="hp-btn hp-btn-light" to="/register">{t('home.closing.cta')}</Link>
          <Link className="hp-btn hp-btn-outline-light" to="/browse-marketplace">{t('home.closing.browse')}</Link>
        </div>
      </div>
    </section>
  )
}
