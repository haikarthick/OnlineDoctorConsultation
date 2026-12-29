import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { NetworkHospital } from './hospitalNetworksShared'

export interface DeleteBranchConfirmModalProps {
  deletingBranch: NetworkHospital
  onClose: () => void
  onConfirm: () => void
  t: (key: string, options?: Record<string, unknown>) => string
}

const DeleteBranchConfirmModal: React.FC<DeleteBranchConfirmModalProps> = ({ deletingBranch, onClose, onConfirm, t }) => {
  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal hn-modal-sm si-0a161398" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h3>🗑️ {t('hospitalNetworks.mf.removeBranch')}</h3>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="hn-modal-body">
          <p>{t('hospitalNetworks.mf.removeAsk', { name: deletingBranch.name })}</p>
          <p className="si-c3b93ebb">{t('hospitalNetworks.mf.removeNote')}</p>
        </div>
        <div className="hn-modal-actions">
          <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button
            type="button"
            className="module-btn primary si-ada871e1"
            onClick={onConfirm}
           {...viewOnlyLock()}>
            🗑️ {t('common.remove')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default DeleteBranchConfirmModal
