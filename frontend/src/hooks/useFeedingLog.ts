import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { useFarmOutbox } from './useFarmOutbox'
import { newOutboxId } from '../utils/farmOutbox'

/**
 * Saving what a pet was fed, with or without signal (NUT-102): when the server cannot be reached the entry waits on the
 * phone and is sent by itself later, under the same key, so it is never counted twice. A refusal is still a refusal.
 */
export function useFeedingLog(onSent?: () => void) {
  const { t } = useTranslation()
  const outbox = useFarmOutbox(onSent)
  const log = async (animalId: string, body: Parameters<typeof apiService.logFeeding>[1], label: string): Promise<{ queued: boolean; data?: any }> => {
    const id = newOutboxId()
    try {
      const res: any = await apiService.logFeeding(animalId, body, id)
      return { queued: false, data: res?.data }
    } catch (err: any) {
      if (err?.response || !outbox.add({ id, kind: 'feeding', payload: { animalId, body }, label })) throw err
      return { queued: true }
    }
  }
  return { log, outbox, queuedMessage: t('farmRecords.outbox.queued') }
}
