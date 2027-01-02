/** VPR-106: a desk check-in made without signal is sent later once, only on its own day. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// A plain stand-in (not vi.fn): vi.fn reports a rejected promise it returned as an error of the test even when the caller handles it.
const calls: unknown[][] = []
let answer: () => Promise<unknown> = async () => ({})
vi.mock('../services/api', () => ({ default: {
  checkInToQueue: (...a: unknown[]) => { calls.push(a); return answer() },
  updateQueueStatus: (...a: unknown[]) => { calls.push(['status', ...a]); return answer() },
} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('../utils/businessDate', () => ({ businessToday: () => '2026-12-23' }))
vi.mock('i18next', () => ({ default: { t: (k: string) => k } }))

import { sendItem } from './useFarmOutbox'

const item = (day: string) => ({ id: 'x1', kind: 'checkIn' as const, label: 'Moti', createdAt: '', payload: { hospitalId: 'h1', body: { bookingId: 'b1', animalId: 'a1' }, day } })

describe('offline desk check-in', () => {
  beforeEach(() => { calls.length = 0; answer = async () => ({}) })

  it('is sent on the day it was made', async () => {
    expect(await sendItem(item('2026-12-23'))).toEqual({ ok: true })
    expect(calls).toEqual([['h1', { bookingId: 'b1', animalId: 'a1' }]])
  })

  it('counts as done when the animal is already in the queue (the first try reached the server)', async () => {
    answer = async () => { throw Object.assign(new Error('409'), { response: { status: 409, data: { error: { code: 'HOSP_ALREADY_QUEUED' } } } }) }
    expect(await sendItem(item('2026-12-23'))).toEqual({ ok: true })
  })

  it('is not sent on a later day: the desk is told to check the patient in again', async () => {
    expect(await sendItem(item('2026-12-22'))).toEqual({ ok: false, reached: true, reason: 'clinicDesk.checkInStale' })
    expect(calls).toEqual([])
  })
})

describe('offline queue step', () => {
  beforeEach(() => { calls.length = 0; answer = async () => ({}) })
  const step = (day: string) => ({ id: 'q1', kind: 'queueStatus' as const, label: 'Moti - discharged', createdAt: '', payload: { hospitalId: 'h1', queueId: 'qq', status: 'discharged', day } })

  it('is sent on its own day', async () => {
    expect(await sendItem(step('2026-12-23'))).toEqual({ ok: true })
    expect(calls).toEqual([['status', 'qq', 'discharged']])
  })

  it('is not sent on a later day, and says so', async () => {
    expect(await sendItem(step('2026-12-20'))).toEqual({ ok: false, reached: true, reason: 'clinicDesk.queueStale' })
    expect(calls).toEqual([])
  })
})
