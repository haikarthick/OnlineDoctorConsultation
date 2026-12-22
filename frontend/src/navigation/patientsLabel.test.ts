import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import fs from 'fs'
import path from 'path'
import { buildMenuItems } from './menuItems'
import type { User } from '../types'

// VPR-032: a vet's animals entry is "Patients" (the practice's patients), never "My Pets"; owners keep their own words
const t = ((key: string) => key) as unknown as TFunction
const label = (role: string) => buildMenuItems(t, { id: 'u', role, roles: [role] } as unknown as User).find(i => i.id === 'animals')?.label

describe('animals menu label per role', () => {
  it('says Patients to a vet, My Pets to a pet owner, My Animals to a farmer', () => {
    expect(label('veterinarian')).toBe('nav.patients')
    expect(label('pet_owner')).toBe('nav.myPets')
    expect(label('farmer')).toBe('nav.myAnimals')
  })

  it('has the Patients word in every language', () => {
    const dir = path.resolve(__dirname, '../locales')
    for (const lang of fs.readdirSync(dir)) {
      const modules = path.join(dir, lang, 'modules')
      if (!fs.existsSync(modules)) continue
      const found = fs.readdirSync(modules).some(f => {
        const j = JSON.parse(fs.readFileSync(path.join(modules, f), 'utf8'))
        return typeof j?.nav?.patients === 'string' && j.nav.patients.trim().length > 0
      })
      expect(found, `${lang}: nav.patients`).toBe(true)
    }
  })
})
