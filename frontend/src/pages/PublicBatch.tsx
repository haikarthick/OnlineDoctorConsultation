import React, { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { userMessage } from '../utils/userMessage'
import { WayToVetLogo } from '../components/WayToVetLogo'
import { BatchPublicCard, type PublicBatch as Batch } from '../components/supplyChain/BatchPublicCard'
import '../components/supplyChain/batchShare.css'

/** What a buyer sees after scanning (J1.3): one page, no app and no sign-in. The language button is the app's own. */
const PublicBatch: React.FC = () => {
  const { t } = useTranslation()
  const { code = '' } = useParams()
  const [batch, setBatch] = useState<Batch | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let active = true
    setBatch(null); setError(null)
    apiService.publicBatch(code)
      .then((res: any) => { if (active) setBatch(res?.data || null) })
      .catch((err: unknown) => { if (active) setError(err) })
    return () => { active = false }
  }, [code])

  return (
    <main className="batch-page">
      {/* someone who scanned the code can always reach the home page (HP-025) */}
      <a className="batch-home" href="/"><WayToVetLogo size={22} variant="full" title={t('common.brand')} /></a>
      {batch ? <BatchPublicCard batch={batch} />
        : error ? <p role="status">{userMessage(error, 'supplyChain.public.failed')}</p>
          : <p role="status">{t('recordActions.loading')}</p>}
    </main>
  )
}

export default PublicBatch
