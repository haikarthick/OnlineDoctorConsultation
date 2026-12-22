import React from 'react'
import type { TFunction } from 'i18next'
import type { VetHospital } from '../../types'
import { getVerificationStatusInfo } from './vetHospitalManageShared'

interface Props {
  t: TFunction
  hospital: VetHospital
  /** how many documents this kind of practice is asked for (practice_types) */
  requiredCount: number
  onManageDocuments: () => void
}

const VerificationBanner: React.FC<Props> = ({ t, hospital, onManageDocuments, requiredCount }) => {
  const vs = hospital.verificationStatus || 'pending_documents'
  const info = getVerificationStatusInfo(requiredCount)[vs]
  if (!info) return null
  return (
    <div className={`verification-banner ${info.className}`}>
      <span className="vstatus-badge">{info.label}</span>
      <span className="vstatus-msg">{info.msg}</span>
      {(vs === 'pending_documents' || vs === 'rejected' || vs === 'suspended') && (
        <button className="vstatus-action-btn" onClick={onManageDocuments}>{t('vetHospitalManage.manageDocuments')}</button>
      )}
    </div>
  )
}

export default VerificationBanner
