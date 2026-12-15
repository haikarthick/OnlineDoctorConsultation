import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The dashboard and medical-record tabs show a status as t(`common.<status>`). A status without a word
 * is shown to the person as the raw key (found: `common.referred`), so every status needs one in every language.
 */
const root = join(__dirname, '..')
const schema = readFileSync(join(root, '../../docker/init.sql'), 'utf8')

/** The values of every `status` CHECK of these tables, wherever init.sql states them. */
const statusesOf = (table: string): string[] => {
  const blocks = [
    ...schema.matchAll(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\);`, 'g')),
    ...schema.matchAll(new RegExp(`ADD CONSTRAINT ${table}_status_check\\s+(CHECK[\\s\\S]*?);`, 'g')),
  ]
  return blocks.flatMap(b => [...b[1].matchAll(/CHECK \(status IN \(([^)]*)\)/g)]
    .flatMap(m => [...m[1].matchAll(/'([a-z_]+)'/g)].map(v => v[1])))
}

describe('every status shown through common.<status> has a word in every language', () => {
  const statuses = [...new Set(['bookings', 'consultations', 'medical_records'].flatMap(statusesOf))]

  it('reads the status lists from the schema', () => {
    expect(statuses).toEqual(expect.arrayContaining(['referred', 'payment_expired', 'no_show', 'completed']))
  })

  it.each(['en', 'hi', 'kn', 'ml', 'ta', 'te'])('%s', (lang) => {
    const words = JSON.parse(readFileSync(join(root, `locales/${lang}/modules/common.json`), 'utf8')).common
    // in_progress is shown with the common.inProgress key
    expect(statuses.filter(s => !words[s === 'in_progress' ? 'inProgress' : s])).toEqual([])
  })
})
