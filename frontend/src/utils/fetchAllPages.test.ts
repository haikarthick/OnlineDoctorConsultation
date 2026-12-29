import { describe, it, expect } from 'vitest'
import { fetchAllPages } from './fetchAllPages'

const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}` }))

describe('fetchAllPages', () => {
  it('reads every page until a short one', async () => {
    const all = await fetchAllPages(async (limit, offset) => rows(Math.min(limit, 250 - offset), offset), 100)
    expect(all).toHaveLength(250)
  })
  it('stops when the server ignores offset (no duplicates, no endless loop)', async () => {
    let calls = 0
    const all = await fetchAllPages(async () => { calls++; return rows(100) }, 100)
    expect(all).toHaveLength(100)
    expect(calls).toBe(2)
  })
  it('stops at the cap', async () => {
    const all = await fetchAllPages(async (limit, offset) => rows(limit, offset), 100, 300)
    expect(all).toHaveLength(300)
  })
})
