import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * A refusal the server sends with a code (CodedError, the pharmacy and role refusals) is shown in the person's own language from
 * `serverMessages.<CODE>`. This guard keeps the two sides together: every code the backend can send has a sentence in all six
 * locales, and no sentence is left without a sender (so nothing rots).
 */
const BACKEND_SRC = path.resolve(__dirname, '../../../backend/src')
const LOCALES = ['en', 'hi', 'kn', 'ml', 'ta', 'te']
const CODE = /['"`]((?:WD|RX|PH|WI|HN|NUT|NOTIF|FACT|MP|NEEDS_VET)_[A-Z0-9_]+|FORBIDDEN_ROLE|ANIMAL_NO_ACCESS|HOSP_NOT_PATIENT|HOSP_RECORD_NOT_HERS|HOSP_ALREADY_QUEUED|HOSP_ALREADY_ADMITTED|HOSP_REFERRAL_SELF|HOSP_REFERRAL_REASON|HOSP_REFERRAL_VET|LINK_ACCESS_DENIED|FARM_REFERENCE_DENIED|FEED_EXPENSE_IN_INVENTORY|FILE_DELETE_FAILED|FILE_IN_USE|FILE_NOT_YOURS|MEDIA_REJECTED|REC_NOT_AUTHOR|AL_NOT_SHARED|FR_GONE|FR_NOT_YOURS|RV_NOT_FOUND|RV_NOT_YOUR_REVIEW|RV_OWN_REVIEW|BM_ANIMAL_NOT_ON_FARM|BM_ALREADY_KEPT|ANIMAL_ACCESS_DENIED|ANIMAL_READ_ONLY|RECORD_ACCESS_DENIED|SENSOR_NOT_ON_FARM|HOSPITAL_NOT_YOURS|REFERRAL_NOT_YOURS|FARM_NO_ACCESS|FARM_ROLE_RECORD|FARM_ROLE_MANAGE_FARM|FARM_ROLE_MANAGE_TEAM|FARM_ROLE_CHANGE_ROLES|FARM_ONE_OWNER|FARM_OWNER_SEAT_FIXED|FARM_MANAGER_LIMITS)['"`]/g

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (p.endsWith('.ts')) out.push(p)
  }
  return out
}

function sentCodes(): Set<string> {
  const codes = new Set<string>()
  for (const file of walk(BACKEND_SRC)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const m of text.matchAll(CODE)) codes.add(m[1])
  }
  return codes
}

const messagesOf = (lang: string): Record<string, string> =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../locales/${lang}/modules/serverMessages.json`), 'utf8')).serverMessages

describe('serverMessages - every coded refusal is translated', () => {
  const sent = sentCodes()

  it('the backend sends codes at all (the scan is not silently empty)', () => {
    expect(sent.size).toBeGreaterThan(20)
  })

  it.each(LOCALES)('%s has a sentence for every code the server sends', lang => {
    const have = messagesOf(lang)
    expect([...sent].filter(c => !(c in have)).sort()).toEqual([])
  })

  it.each(LOCALES)('%s has no sentence nobody sends', lang => {
    expect(Object.keys(messagesOf(lang)).filter(c => !sent.has(c)).sort()).toEqual([])
  })

  it('every translation keeps the same {{values}} as English', () => {
    const en = messagesOf('en')
    const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) || []).sort().join(',')
    for (const lang of LOCALES) {
      const have = messagesOf(lang)
      for (const code of Object.keys(en)) expect([lang, code, vars(have[code] || '')]).toEqual([lang, code, vars(en[code])])
    }
  })
})
