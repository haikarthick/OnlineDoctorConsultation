import React from 'react'
import { useTranslation } from 'react-i18next'

export interface PublicBatch {
  product: string; batchNumber: string; productionDate: string | null; useByDate: string | null
  farmName: string; district: string | null; state: string | null; recalled: boolean
  steps: Array<{ type: string; date: string }>
}

/** Exactly what a buyer reads - used by the public page and by the farm's preview, so the two cannot differ. */
export const BatchPublicCard: React.FC<{ batch: PublicBatch }> = ({ batch }) => {
  const { t, i18n } = useTranslation()
  const date = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(i18n.language)
  return (
    <div className="batch-public">
      {batch.recalled && <p className="batch-public-recall" role="alert">{t('supplyChain.public.recalled')}</p>}
      <h2>{t(`supplyChain.products.${batch.product}`, { defaultValue: batch.product })}</h2>
      <p>{t('supplyChain.public.batch', { number: batch.batchNumber })}</p>
      <p><strong>{batch.farmName}</strong>{[batch.district, batch.state].filter(Boolean).length ? ` · ${[batch.district, batch.state].filter(Boolean).join(', ')}` : ''}</p>
      {batch.productionDate && <p>{t('supplyChain.public.madeOn', { date: date(batch.productionDate) })}</p>}
      {batch.useByDate && <p>{t('supplyChain.public.useBy', { date: date(batch.useByDate) })}</p>}
      {batch.steps.length > 0 && (
        <ol className="batch-public-steps">
          {batch.steps.map((s, i) => <li key={`${s.type}-${i}`}><strong>{t(`supplyChain.steps.${s.type}`)}</strong> <span>{date(s.date)}</span></li>)}
        </ol>
      )}
      <p className="batch-public-note">{t('supplyChain.public.recordedBy')}</p>
    </div>
  )
}
