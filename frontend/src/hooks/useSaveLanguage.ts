import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'

/** Remember on the account which language this person reads, so what is emailed to them is in it too. */
export function useSaveLanguage(userId?: string) {
  const { i18n } = useTranslation()
  useEffect(() => {
    if (!userId) return
    const language = (i18n.resolvedLanguage || i18n.language || 'en').slice(0, 2)
    apiService.updateProfile({ language }).catch((err: any) => console.error('Language could not be saved:', err?.message))
  }, [userId, i18n.language, i18n.resolvedLanguage])
}
