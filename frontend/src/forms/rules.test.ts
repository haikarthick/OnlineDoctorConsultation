import { describe, it, expect } from 'vitest'
import { required, personName, email, mobile, normalizeMobile, passwordRules, sameAs, numberBetween, minLength, ticked, emailOrMobile, firstError, PASSWORD_RULES } from './rules'

const run = (rule: ReturnType<typeof required>, v: string, values = {}) => rule(v, values)

describe('form rules (FRM-003, FRM-012)', () => {
  it('required: blank or spaces is missing and names the field', () => {
    expect(run(required('Email'), '   ')).toEqual({ key: 'forms.required', params: { field: 'Email' } })
    expect(run(required('Email'), 'a')).toBeNull()
  })

  it('person names are accepted in every script and rejected only for digits or symbols', () => {
    const r = personName('Name')
    for (const ok of ['Jane', "D'Souza", 'Mary-Ann', 'கார்த்திக்', 'कुमार', 'ಕುಮಾರ್', 'അനിൽ', 'రమేష్']) expect(run(r, ok)).toBeNull()
    expect(run(r, 'J')?.key).toBe('forms.minLength')
    expect(run(r, 'Jane3')?.key).toBe('forms.nameLetters')
    expect(run(r, 'a@b')?.key).toBe('forms.nameLetters')
  })

  it('email ignores spaces and case, rejects the obviously wrong', () => {
    expect(run(email, ' Jane@Example.COM ')).toBeNull()
    expect(run(email, 'jane@')?.key).toBe('forms.email')
    expect(run(email, 'jane example.com')?.key).toBe('forms.email')
  })

  it('mobile accepts the ways people type a number and mirrors the server', () => {
    for (const ok of ['98765 43210', '+91-98765-43210', '09876543210', '919876543210', '9876543210', '+1 415 555 2671']) expect(normalizeMobile(ok)).not.toBeNull()
    expect(normalizeMobile('98765 43210')).toBe('+919876543210')
    for (const bad of ['12345', '5551234567', 'abc', '']) expect(normalizeMobile(bad)).toBeNull()
    expect(run(mobile, '12345')?.key).toBe('forms.mobile')
  })

  it('password rules list what is missing; confirm must match', () => {
    const r = passwordRules('Password')
    expect(run(r, '')?.key).toBe('forms.required')
    expect(run(r, 'alllower1')?.key).toBe('forms.passwordWeak')
    expect(run(r, 'Password1')).toBeNull()
    expect(PASSWORD_RULES.filter(x => x.test('abc')).map(x => x.id)).toEqual(['lower'])
    expect(sameAs('password')('x', { password: 'y' })?.key).toBe('forms.passwordMismatch')
    expect(sameAs('password')('y', { password: 'y' })).toBeNull()
  })

  it('numbers, lengths, ticks and the sign-in box', () => {
    expect(run(numberBetween('Years', 0, 60), '61')?.key).toBe('forms.numberBetween')
    expect(run(numberBetween('Years', 0, 60), '')).toBeNull()
    expect(run(minLength('Licence', 3), 'ab')?.key).toBe('forms.minLength')
    expect(run(ticked('x.y'), 'false')?.key).toBe('x.y')
    expect(run(ticked('x.y'), 'true')).toBeNull()
    expect(run(emailOrMobile('k'), 'jane@example.com')).toBeNull()
    expect(run(emailOrMobile('k'), '98765 43210')).toBeNull()
    expect(run(emailOrMobile('k'), '12345')?.key).toBe('k')
  })

  it('the first complaint wins, so there is one thing to fix at a time', () => {
    expect(firstError([required('A'), email], '', {})?.key).toBe('forms.required')
    expect(firstError([required('A'), email], 'x', {})?.key).toBe('forms.email')
  })
})
