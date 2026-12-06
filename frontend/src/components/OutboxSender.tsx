import { useFarmOutbox } from '../hooks/useFarmOutbox'

/** Lives in the app frame, so what was saved without signal is sent from whatever screen is open. */
export default function OutboxSender(): null {
  useFarmOutbox()
  return null
}
