import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * HARNESS RULE H18 - a form never goes silent on a person (owner request 2026-12-09, ledger FRM-019).
 *
 * "I filled in what I could, pressed Create account and nothing happened" is a defect on every screen. Two patterns cause it
 * and are checked in every .tsx file:
 *   1. a submit button disabled because input is missing (`disabled={!canSave}`, `disabled={!name.trim()}`): the person gets a dead
 *      button and no reason. A submit button may be disabled only while a save is running (busy / loading / saving ...).
 *   1b. the same dead button outside a <form> (a dialog or sheet whose primary action is `disabled={!reason.trim()}`): counted as `deadAction`
 *      when the button is a primary, danger or confirm action. A button disabled by STATE (nothing unread, nothing changed, a loading row) is
 *      not input and is listed in the allowlist with a `why`.
 *   2. a <form> without `noValidate`: the browser then shows its own bubble in the browser's language and the app's translated,
 *      per-field sentences never run. Forms use `useFormErrors` + `FormField` (frontend/src/forms) and `noValidate`.
 *
 * Existing screens are listed in formsPattern.allowlist.json with how many of each they still have. The list is a RATCHET: it may only
 * shrink. A file that has fewer than listed must lower its number (this test says so), and a file not listed must have none.
 * Never raise a number or add a file to get green; move the screen onto the pattern instead (work package WP-12).
 */
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWLIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'formsPattern.allowlist.json')

const BUSY = /\b(?:busy|loading|saving|submitting|sending|working|pending|isSaving|isLoading|isSubmitting|saved|creating|updating|uploading|running|generating|searching|checking|busyId|deactivating|approvingId|actionLoading)\b/g

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'locales') walk(full, out) }
    else if (/\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name)) out.push(full)
  }
  return out
}

/** The text of the JSX opening tag that starts at `start` (`<button ...>`), tracking {braces} so an arrow `=>` does not end it. */
function openingTag(src: string, start: number): string {
  let depth = 0
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth <= 0 && src[i - 1] !== '=') return src.slice(start, i + 1)
  }
  return src.slice(start, start + 600)
}

/** Does this disabled={...} expression depend on something other than "a save is running"? */
function disabledByInput(expr: string): boolean {
  const rest = expr.replace(BUSY, '')
  return /!\s*[\w(]/.test(rest.replace(/!==?/g, '')) || /\.trim\(\)|\.length|===?\s*(?:''|""|null|undefined|0)\b/.test(rest)
}

/** The text inside `disabled={ ... }` in a tag, matched to its own closing brace (so the next attribute is never read as part of it). */
function disabledExpr(tag: string): string | null {
  const i = tag.search(/\bdisabled=\{/)
  if (i < 0) return null
  const start = tag.indexOf('{', i)
  let depth = 0
  for (let k = start; k < tag.length; k++) {
    if (tag[k] === '{') depth++
    else if (tag[k] === '}' && --depth === 0) return tag.slice(start + 1, k)
  }
  return null
}

export function scan(src: string): { deadSubmit: number; deadAction: number; noValidate: number } {
  let deadSubmit = 0
  let deadAction = 0
  let noValidate = 0
  for (const m of src.matchAll(/<button\b/g)) {
    const tag = openingTag(src, m.index!)
    const d = disabledExpr(tag)
    if (d === null || !disabledByInput(d)) continue
    if (/type=["']submit["']/.test(tag)) deadSubmit++
    else if (/primary|danger|confirm/i.test(tag)) deadAction++
  }
  for (const m of src.matchAll(/<form\b/g)) {
    if (!/\bnoValidate\b/.test(openingTag(src, m.index!))) noValidate++
  }
  return { deadSubmit, deadAction, noValidate }
}

type Counts = { deadSubmit: number; deadAction: number; noValidate: number }
const found: Record<string, Counts> = {}
for (const f of walk(SRC)) {
  const r = scan(fs.readFileSync(f, 'utf8'))
  if (r.deadSubmit || r.deadAction || r.noValidate) found[path.relative(SRC, f).replace(/\\/g, '/')] = r
}

if (process.env.UPDATE_FORMS_ALLOWLIST === '1') {
  // A `why` written by hand (a button disabled by state, not by missing input) survives regeneration.
  const before: Record<string, { why?: string }> = fs.existsSync(ALLOWLIST) ? JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8')) : {}
  const merged = Object.entries(found).map(([f, r]) => [f, before[f]?.why ? { ...r, why: before[f].why } : r] as const)
  fs.writeFileSync(ALLOWLIST, JSON.stringify(Object.fromEntries(merged.sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n')
}
const allowed: Record<string, Partial<Counts> & { why?: string }> = JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8'))
const had = (f: string, k: keyof Counts) => allowed[f]?.[k] ?? 0

describe('H18 - forms never go silent', () => {
  it('the scanner recognises a dead submit button and a form without noValidate', () => {
    expect(scan('<button type="submit" disabled={saving || !form.name.trim()}>x</button>').deadSubmit).toBe(1)
    expect(scan('<button type="submit" className="a" disabled={!canSubmit}>x</button>').deadSubmit).toBe(1)
    expect(scan('<button type="submit" disabled={busy}>x</button>').deadSubmit).toBe(0)
    expect(scan('<button type="submit" disabled={loading || saving}>x</button>').deadSubmit).toBe(0)
    expect(scan('<button type="button" disabled={!x}>x</button>').deadSubmit).toBe(0)
    expect(scan('<button className="btn btn-primary" disabled={busy || !reason.trim()} onClick={go}>x</button>').deadAction).toBe(1)
    expect(scan('<button className="btn btn-primary" disabled={busy} onClick={go}>x</button>').deadAction).toBe(0)
    expect(scan('<button className="btn" disabled={!x} onClick={go}>x</button>').deadAction).toBe(0)
    expect(scan('<button className="btn btn-primary" disabled={busy} onClick={() => run(reason.trim() || x)}>x</button>').deadAction).toBe(0)
    expect(scan('<button className="btn btn-danger" disabled={!!busyId} onClick={stop}>x</button>').deadAction).toBe(0)
    expect(scan('<form onSubmit={e => { e.preventDefault() }}>').noValidate).toBe(1)
    expect(scan('<form onSubmit={e => { e.preventDefault() }} noValidate>').noValidate).toBe(0)
  })

  it('the reference screens are fully on the pattern', () => {
    for (const f of ['pages/Register.tsx', 'pages/Login.tsx', 'pages/ForgotPassword.tsx', 'pages/ResetPassword.tsx', 'pages/JoinFarm.tsx', 'pages/AcceptHospitalInvite.tsx', 'components/mobile/StepForm.tsx']) {
      expect(found[f], `${f} must have no dead submit button and every form must have noValidate`).toBeUndefined()
    }
  })

  it('no file has more silent forms than the allowlist says (a new screen must use the pattern)', () => {
    const worse = Object.entries(found).filter(([f, r]) => r.deadSubmit > had(f, 'deadSubmit') || r.deadAction > had(f, 'deadAction') || r.noValidate > had(f, 'noValidate'))
      .map(([f, r]) => `${f}: ${r.deadSubmit} dead submit / ${r.deadAction} dead action / ${r.noValidate} without noValidate (allowed ${had(f, 'deadSubmit')} / ${had(f, 'deadAction')} / ${had(f, 'noValidate')})`)
    expect(worse).toEqual([])
  })

  it('the allowlist only shrinks: a screen moved onto the pattern lowers its number or leaves the list', () => {
    const stale = Object.entries(allowed).filter(([f]) => (found[f]?.deadSubmit ?? 0) < had(f, 'deadSubmit') || (found[f]?.deadAction ?? 0) < had(f, 'deadAction') || (found[f]?.noValidate ?? 0) < had(f, 'noValidate'))
      .map(([f]) => `${f}: improved - run UPDATE_FORMS_ALLOWLIST=1 npx vitest run src/guards/formsPattern.guard.test.ts and commit the smaller list`)
    expect(stale).toEqual([])
  })
})
