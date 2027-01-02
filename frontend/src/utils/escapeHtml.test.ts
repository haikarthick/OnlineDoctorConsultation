import { describe, it, expect } from 'vitest'
import { escapeHtml } from './escapeHtml'

describe('escapeHtml', () => {
  it('prints markup as text and keeps ordinary names, any script', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;')
    expect(escapeHtml("Raja's cow & calf")).toBe('Raja&#39;s cow &amp; calf')
    expect(escapeHtml('லட்சுமி')).toBe('லட்சுமி')
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(42)).toBe('42')
  })
})
