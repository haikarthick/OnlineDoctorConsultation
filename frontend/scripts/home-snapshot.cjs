/**
 * HP-017: the home page as plain HTML inside index.html's <noscript>, built from the English home copy at build time.
 * Readers that do not run JavaScript (most AI assistants' crawlers, link previews, very old phones) then still read what
 * waytovet is and does, with links to the public pages. The same words people see on the home page, nothing more:
 * no numbers, no testimonials, nothing behind an admin switch (the grooming door and FAQ extras are left out).
 */
const fs = require('fs')
const path = require('path')

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const PERSONAS = ['pet', 'farm', 'vet', 'hospital', 'market'] // 'groom' is behind the grooming switch
const LINKS = [['/vets', 'doorVet'], ['/browse-marketplace', 'doorMarket'], ['/verify', null]]

/** Which persona bullets sit behind a switch, read from the one list the home page itself uses (homeContent.ts POINT_FLAGS). */
function flaggedPoints(root) {
  const src = fs.readFileSync(path.join(root, 'src/components/home/homeContent.ts'), 'utf8')
  const block = src.slice(src.indexOf('export const POINT_FLAGS'), src.indexOf('export const STEP_FLAGS'))
  const out = {}
  for (const m of block.matchAll(/(\w+): \[([^\]]*)\]/g)) out[m[1]] = m[2].split(',').map(x => x.trim() !== 'undefined')
  return out
}

function homeSnapshotHtml(root = path.resolve(__dirname, '..')) {
  const home = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en/modules/home.json'), 'utf8')).home
  const flags = flaggedPoints(root)
  const out = []
  out.push(`<h1>${esc(home.hero.title)}</h1>`, `<p>${esc(home.hero.subtitle)}</p>`)
  out.push('<ul>')
  for (const [href, key] of LINKS) {
    const label = key ? home.hero[key]?.title : 'Check a certificate'
    if (label) out.push(`<li><a href="${href}">${esc(label)}</a></li>`)
  }
  out.push('<li><a href="/register">Sign up</a></li>', '<li><a href="/login">Sign in</a></li>', '</ul>')
  out.push(`<h2>${esc(home.personas.title)}</h2>`)
  for (const key of PERSONAS) {
    const p = home.personas[key]
    if (!p) continue
    out.push(`<h3>${esc(p.title)}</h3>`, `<p>${esc(p.text)}</p>`)
    const points = (Array.isArray(p.points) ? p.points : []).filter((_, i) => !(flags[key] || [])[i])
    if (points.length) out.push(`<ul>${points.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`)
  }
  if (Array.isArray(home.faq?.items) && home.faq.items.length) {
    out.push(`<h2>${esc(home.faq.title)}</h2>`)
    for (const item of home.faq.items) out.push(`<h3>${esc(item.q)}</h3>`, `<p>${esc(item.a)}</p>`)
  }
  return `<noscript><main id="home-snapshot">${out.join('')}</main></noscript>`
}

/**
 * HP-021: the home's header and hero as real, visible HTML, painted as soon as the page and the main stylesheet arrive (about
 * a second on a 4G phone) instead of after all the app code and translations load. Same classes and the home's own CSS
 * (src/pages/Home.css, all scoped to .home-page), so the live page replaces it in the same frame without a jump
 * (src/utils/homeFirstPaint.ts; Home removes it in a layout effect). The script right after it removes it before the first
 * paint on any other address, for a signed-in person, and for a person whose language is not English.
 */
function homeFirstPaintHtml(root = path.resolve(__dirname, '..')) {
  const home = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en/modules/home.json'), 'utf8')).home
  const css = fs.readFileSync(path.join(root, 'src/pages/Home.css'), 'utf8').replace(/<\/style/gi, '')
  const h = home.hero, n = home.nav || {}
  const nav = [['/vets', n.findVet], ['/browse-marketplace', n.buySell], ['/#farms', n.farms], ['/#vets', n.vets], ['/#hospitals', n.hospitals], ['/verify', n.verify]]
    .filter(([, label]) => label).map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join('')
  const doors = [['doorVet', '🩺', '/vets'], ['doorMarket', '🛒', '/browse-marketplace'], ['doorFarm', '🐄', '/register?role=farmer']]
    .filter(([key]) => h[key]).map(([key, icon, href]) => `<li><a class="hp-door" href="${href}"><span class="hp-door-icon" aria-hidden="true">${icon}</span><span class="hp-door-text"><strong>${esc(h[key].title)}</strong><span>${esc(h[key].text)}</span></span><span class="hp-door-go" aria-hidden="true">→</span></a></li>`).join('')
  // While the copy shows, the app's own area waits hidden at the same place (top of the page), so nothing moves when the
  // live page takes over and the loading spinner never shows below the copy.
  // The brand name is the admin's (Admin > Home page and brand), so the copy leaves its place empty for the live page.
  const hold = '#home-first-paint~#root{position:absolute;top:0;left:0;right:0;visibility:hidden}'
  const html = `<style id="home-first-paint-css">${hold}${css}</style>`
    + `<div id="home-first-paint" class="home-page"><header class="hp-header"><div class="hp-bar hp-wrap">`
    + `<a href="/" class="hp-brand" aria-label="${esc(n.home || 'Home')}"></a><nav class="hp-nav">${nav}</nav>`
    + `<div class="hp-bar-end"><a class="hp-btn hp-btn-ghost hp-hide-sm" href="/login">${esc(n.signIn || 'Sign in')}</a><a class="hp-btn hp-btn-primary" href="/register">${esc(n.signUp || 'Sign up')}</a></div>`
    + `</div></header><main><section class="hp-hero"><div class="hp-wrap"><h1>${esc(h.title)}</h1><p class="hp-lead">${esc(h.subtitle)}</p>`
    + (h.doors ? `<h2 class="hp-doors-q">${esc(h.doors)}</h2>` : '') + `<ul class="hp-doors">${doors}</ul>`
    + `<p class="hp-hero-links"><a href="/verify">${esc(h.verifyLink || 'Check a certificate')}</a><span aria-hidden="true"> · </span><span>${esc(h.haveAccount || '')} <a href="/login">${esc(h.signIn || 'Sign in')}</a></span></p>`
    + `</div></section></main></div>`
    + `<script>(function(){try{var q=new URLSearchParams(location.search).get('lang');var l=q||localStorage.getItem('vetcare_language')||(navigator.languages&&navigator.languages[0])||navigator.language||'en';l=String(l).slice(0,2).toLowerCase();`
    + `if(['en','hi','ta','te','kn','ml'].indexOf(l)<0)l='en';if(location.pathname!=='/'||l!=='en'||localStorage.getItem('authToken')){var d=document.getElementById('home-first-paint');if(d)d.remove();var c=document.getElementById('home-first-paint-css');if(c)c.remove();}}catch(e){}})();</script>`
  return html
}

/** Vite plugin: puts the snapshot in the built index.html (not in the dev server, which always runs JavaScript). */
function homeSnapshotPlugin() {
  return {
    name: 'waytovet-home-snapshot',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<div id="root">', `${homeSnapshotHtml()}\n    ${homeFirstPaintHtml()}\n    <div id="root">`)
    },
  }
}

module.exports = { homeSnapshotHtml, homeFirstPaintHtml, homeSnapshotPlugin, flaggedPoints }
