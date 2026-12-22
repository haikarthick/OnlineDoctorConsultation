import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import i18n from 'i18next'
import apiService from '../services/api'
import { businessToday } from '../utils/businessDate'
import { useAuth } from '../context/AuthContext'
import { userMessage, serverErrorCode } from '../utils/userMessage'
import {
  retryConfirmed, discard, enqueue, flushOutbox, getOutbox, subscribeOutbox, subscribeSent,
  type OutboxItem, type SendResult,
} from '../utils/farmOutbox'

const EMPTY: OutboxItem[] = []

/** Sends one waiting entry. "Reached" means the server answered at all (even to refuse it). */
export async function sendItem(item: OutboxItem): Promise<SendResult> {
  try {
    if (item.kind === 'feeding') {
      const { animalId, body } = item.payload as { animalId: string; body: Record<string, unknown> }
      await apiService.logFeeding(animalId, body as any, item.id)
    } else if (item.kind === 'event') await apiService.saveGroupEvent(item.payload as any, item.id) // id = the Idempotency-Key
    else if (item.kind === 'clinicVisit') {
      // VPR-139: a receipt the desk wrote without signal; the id is its Idempotency-Key, so it is never written twice
      const { hospitalId, body } = item.payload as { hospitalId: string; body: Record<string, unknown> }
      await apiService.createClinicReceipt(hospitalId, body, item.id)
    }
    else if (item.kind === 'checkIn') {
      // VPR-106: a desk check-in made without signal. It counts only on the day it was made; the server refuses a second
      // check-in of the same animal that day, which here means it already went through.
      const { hospitalId, body, day } = item.payload as { hospitalId: string; body: Record<string, unknown>; day: string }
      if (day !== businessToday()) return { ok: false, reached: true, reason: i18n.t('clinicDesk.checkInStale') }
      try { await apiService.checkInToQueue(hospitalId, body as any) }
      catch (err) { if (serverErrorCode(err) !== 'HOSP_ALREADY_QUEUED') throw err }
    }
    else if (item.kind === 'queueStatus') {
      // VPR-106: a queue step (exam, treatment, discharge, no-show) tapped without signal. Same day only; the server treats a
      // step the row already has as done, so a replay never writes the discharge record twice.
      const { queueId, status, day } = item.payload as { queueId: string; status: string; day: string }
      if (day !== businessToday()) return { ok: false, reached: true, reason: i18n.t('clinicDesk.queueStale') }
      await apiService.updateQueueStatus(queueId, status)
    }
    else if (item.kind === 'treatment') {
      const { farmId, ...body } = item.payload as { farmId: string } & Record<string, unknown>
      await apiService.addSelfTreatment(farmId, { ...(body as any), id: item.id }) // id = the row id, so a replay makes no second row
    } else if (item.kind === 'correction') {
      const c = item.payload as { source: 'prescription' | 'self'; sourceId: string; lastDoseOn: string | null }
      if (c.source === 'prescription') await apiService.correctTreatmentCourse(c.sourceId, c.lastDoseOn)
      else await apiService.correctSelfTreatmentCourse(c.sourceId, c.lastDoseOn)
    } else await apiService.saveFarmRecord(item.payload as any)
    return { ok: true }
  } catch (err: any) {
    const stillSaving = serverErrorCode(err) === 'SAVE_IN_PROGRESS'
    return { ok: false, reached: !!err?.response && !stillSaving, reason: userMessage(err) }
  }
}

/**
 * The farm outbox for the signed-in person: the entries waiting to be sent, and what to do with them. It
 * tries to send when the screen opens, when the phone comes back online, and every 30 seconds while
 * anything is waiting. `onSent` runs after something was sent, so the screen can reload.
 */
export function useFarmOutbox(onSent?: () => void) {
  const { user } = useAuth()
  const userId = user?.id || ''
  const items = useSyncExternalStore(subscribeOutbox, () => (userId ? getOutbox(userId) : EMPTY), () => EMPTY)
  const onSentRef = useRef(onSent)
  onSentRef.current = onSent

  const flush = useCallback(async () => {
    if (!userId || getOutbox(userId).length === 0) return { sent: 0, offline: false }
    return flushOutbox(userId, sendItem)
  }, [userId])

  useEffect(() => subscribeSent(() => onSentRef.current?.()), [])

  useEffect(() => {
    void flush()
    const onOnline = () => { void flush() }
    window.addEventListener('online', onOnline)
    const timer = window.setInterval(() => { if (getOutbox(userId).some(i => !i.error)) void flush() }, 30000)
    return () => { window.removeEventListener('online', onOnline); window.clearInterval(timer) }
  }, [flush, userId])

  return {
    items,
    waiting: items.filter(i => !i.error).length,
    refused: items.filter(i => !!i.error).length,
    flush,
    add: (entry: Omit<OutboxItem, 'id' | 'createdAt'> & { id?: string }) => (userId ? enqueue(userId, entry) : null),
    discard: (id: string) => { if (userId) discard(userId, id) },
    retry: (id: string) => { if (userId) { retryConfirmed(userId, id); void flush() } },
  }
}
