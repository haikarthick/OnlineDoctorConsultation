import React from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  docViewModal: { url: string; name: string; error?: string } | null
  onClose: () => void
}

/** Shows one KYC paper. `url` is a local copy fetched through the signed-in route; empty while it loads. */
const DocViewerModal: React.FC<Props> = ({ docViewModal, onClose }) => {
  const { t } = useTranslation()
  if (!docViewModal) return null
  return (
    <div className="si-9c6164ca" onClick={onClose}>
      <div className="si-56d8d394" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={docViewModal.name}>
        <div className="si-95e025b0">
          <h3 className="si-36330245">📄 {docViewModal.name}</h3>
          <button type="button" onClick={onClose} className="si-06279df8" aria-label={t('common.close')}>✕</button>
        </div>
        <div className="si-c9793de6">
          {docViewModal.error
            ? <div className="alert alert-error" role="alert">{docViewModal.error}</div>
            : !docViewModal.url
              ? <p>{t('common.loading')}</p>
              : /\.(jpe?g|png|gif|webp)$/i.test(docViewModal.name)
                ? <img src={docViewModal.url} alt={docViewModal.name} className="si-e8617b4e" />
                : <iframe src={docViewModal.url} title={docViewModal.name} className="si-066874ad" />
          }
        </div>
      </div>
    </div>
  )
}

export default DocViewerModal
