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
const CODE = /['"`]((?:SAVE_IN|FEED_DRAFT|TRC|SC|BK|FORM|VAL|ADM|HSP|FMG|MD|GEN|AN|AU|PY|RF|PO|WW|GR|INV|FM|WD|RX|PH|WI|HN|NUT|NOTIF|FACT|MP|NEEDS_VET|DEVICE|PLACE|FARM_ADVICE|DESK|PUB|CP|DT|LRN)_[A-Z0-9_]+|SENSOR_READING_IN_RECORDS|FILE_MISSING|FILE_BAD_FOLDER|FORBIDDEN_ROLE|ANIMAL_NO_ACCESS|HOSP_NOT_PATIENT|HOSP_RECORD_NOT_HERS|HOSP_ALREADY_QUEUED|HOSP_OWNER_CLOSED|HOSP_ALREADY_ADMITTED|HOSP_REFERRAL_SELF|HOSP_REFERRAL_REASON|HOSP_REFERRAL_VET|LINK_ACCESS_DENIED|FARM_REFERENCE_DENIED|FEED_EXPENSE_IN_INVENTORY|FILE_DELETE_FAILED|FILE_IN_USE|FILE_NOT_YOURS|MEDIA_REJECTED|REC_NOT_AUTHOR|AL_NOT_SHARED|FR_GONE|FR_NOT_YOURS|RV_NOT_FOUND|RV_NOT_YOUR_REVIEW|RV_OWN_REVIEW|RV_VISIT_NOT_YOURS|RV_VISIT_DONE|BM_ANIMAL_NOT_ON_FARM|BM_ALREADY_KEPT|ANIMAL_ACCESS_DENIED|ANIMAL_READ_ONLY|RECORD_ACCESS_DENIED|SENSOR_NOT_ON_FARM|HOSPITAL_NOT_YOURS|REFERRAL_NOT_YOURS|FARM_NO_ACCESS|FARM_ROLE_RECORD|FARM_ROLE_MANAGE_FARM|FARM_ROLE_MANAGE_TEAM|FARM_ROLE_CHANGE_ROLES|FARM_ONE_OWNER|FARM_OWNER_SEAT_FIXED|FARM_MANAGER_LIMITS|ADMIN_ONLY|OWN_SUMMARY_ONLY|ANIMAL_OPEN_NEEDS_BOOKING|CLIENT_ANIMALS_NEED_BOOKING|ANIMAL_UPDATE_DENIED|ANIMAL_DELETE_DENIED|DOCTOR_CHOICE_OWNER_ONLY|BOOKING_CONFIRM_VET_ONLY|BOOKING_CANCEL_NOT_YOURS|BOOKING_RESCHEDULE_NOT_YOURS|BOOKING_CHANGE_DOCTOR_BOOKER_ONLY|BOOKING_LOG_NOT_YOURS|CERT_NOT_YOURS|CERT_VET_ONLY|CONSULT_NEEDS_APPOINTMENT|CONSULT_BOOKING_CLOSED|CONSULT_FINISHED|CONSULT_APPT_NOT_FOUND|CONSULT_VIEW_DENIED|CONSULT_UPDATE_DENIED|FARM_ROLE_GENERIC|HOSP_DOC_UPLOAD_ROLE|HOSP_NOT_MEMBER|NET_APPROVE_ADMIN|ROLE_INSUFFICIENT|REC_CONFIDENTIAL|REC_ARCHIVE_DENIED|LAB_VET_ONLY|AUDIT_ADMIN_VET|AUDIT_OPEN_FROM_RECORD|RX_VET_ONLY|RX_VIEW_DENIED|SCHEDULE_VET_ONLY|VET_HOSPITAL_CREATE_VET_ONLY|HOSP_OWNER_ONLY|VET_PROFILE_VET_ONLY|VIDEO_NOT_YOURS|GROUP_SHARE_OWNER_ONLY|FARM_VET_NOT_BOOKED|INVITE_OTHER_PERSON|GROOMING_PROVIDER_ONLY|GROOMING_PET_NOT_YOURS|GROOMING_DISPUTE_CUSTOMER|GROOMING_EXTRA_CUSTOMER|GROOMING_ORDER_NOT_YOURS|GROOMING_MANAGER_ONLY|GROUP_NOT_SHARED|CONSENT_NOT_YOURS|NET_NOT_ACTIVE_MEMBER|NET_ENROL_NO_PRIOR_LINK|NET_NOT_MEMBER|NET_SETTINGS_ADMIN|NET_SELF_APPROVE|NET_BRANCH_CREATE_DENIED|NET_DEACTIVATE_ADMIN|INVOICE_NOT_YOURS|PAY_BOOKING_NOT_YOURS|PAYMENT_NOT_YOURS|RECEIPT_NOT_YOURS|REFERRAL_BOOKED_DOCTOR_ONLY|REFERRAL_CONSULTING_DOCTOR_ONLY|PAY_REFERRAL_NOT_YOURS|HOSPITAL_DATA_ISOLATED|ACCESS_CHECK_FAILED|VIDEO_TOO_LONG|ACCESS_DENIED|VACC_FARM_TEAM_ONLY|VACC_GROUP_TEAM_ONLY|NET_OWN_BRANCH_ONLY|NET_REMOVE_BRANCH_ADMIN|NET_APPROVAL_HISTORY_ADMIN|NET_MEMBER_UPDATE_DENIED|NET_DIRECTOR_OWN_BRANCH|NET_DIRECTOR_NO_CORPORATE|NET_INVITES_ADMIN|BOOKING_NOT_YOURS)['"`]/g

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
