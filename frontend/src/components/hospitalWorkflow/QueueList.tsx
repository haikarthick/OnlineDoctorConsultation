import type { TFunction } from 'i18next'
import { ProtectedWildlifeNote } from '../shared/ProtectedWildlifeNote'

interface QueueListProps {
  queue: any[]
  queueStatusFilter: string
  t: TFunction
  speciesLabel: (species: string, t: TFunction) => string
  formatDateTime: (date: any) => string
  onTriage: (q: any) => void
  onStatusChange: (id: string, status: string) => void
  /** Queue rows whose last step was tapped without signal and still waits on this phone (VPR-106). */
  waitingIds?: Set<string>
  clinical: boolean
  canTriage: boolean
  /** A clinic outside a network writes its receipt from here. */
  onReceipt?: (q: any) => void
  /** Consent signed at the desk, clinics outside a network only. */
  onConsent?: (q: any) => void
  /** Name the owner of an emergency animal registered without one, clinics outside a network only (VPR-055). */
  onOwnerDetails?: (q: any) => void
  /** VPR-045/047: the numbers of a family this clinic registered that has not set up the app yet */
  onFamilyNumbers?: (q: any) => void
}

export default function QueueList({ queue, queueStatusFilter, t, speciesLabel, formatDateTime, onTriage, onStatusChange, waitingIds, clinical, canTriage, onReceipt, onConsent, onOwnerDetails, onFamilyNumbers }: QueueListProps) {
  let filtered = queue
  if (queueStatusFilter === 'emergency') {
    filtered = queue.filter(q => q.priority === 'emergency')
  } else if (queueStatusFilter) {
    filtered = queue.filter(q => q.status === queueStatusFilter)
  }

  return (
    <div className="si-977f8af1">
      {filtered.length === 0 && <p className="si-d91f9779">{t('hospitalWorkflow.noPatients')}</p>}
      {filtered.map((q, idx) => (
        <div key={q.id} className={`hw-queue-row pri-${q.priority}`}>
          {/* Queue position: per-status index when filtered, global number when unfiltered */}
          <div className="si-88c652ba">
            <div className="si-2602e7d1">
              #{queueStatusFilter ? idx + 1 : q.queue_number}
            </div>
            {queueStatusFilter && (
              <div className="si-0de1dca7">Q#{q.queue_number}</div>
            )}
          </div>
          <div className="si-42eae7d1">
            <div className="si-b2cfcbec">{q.animal_name || t('hospitalWorkflow.unknownPatient')} <span className="si-db3602ae">({speciesLabel(q.animal_species, t)}{q.animal_breed ? ` - ${q.animal_breed}` : ''})</span></div>
            {/* HP-042: the queue row has its own Discharge button - a rescued wild animal goes to the forest department */}
            <ProtectedWildlifeNote species={q.animal_species} breed={q.animal_breed} />
            <div className="si-4801fc30">{t('hospitalWorkflow.owner')}: {q.owner_unknown ? t('hospitalWorkflow.ownerUnknown') : `${q.owner_first_name || ''} ${q.owner_last_name || ''}`}
              {q.owner_unknown && onOwnerDetails && <>{' '}<button type="button" className="cd-action" onClick={() => onOwnerDetails(q)}>{t('hospitalWorkflow.addOwner')}</button></>}
              {!q.owner_unknown && q.owner_desk_family && onFamilyNumbers && <>{' '}<button type="button" className="cd-action" onClick={() => onFamilyNumbers(q)}>{t('familyNumbers.desk.open')}</button></>}
            </div>
            {q.enterpriseName && (
              <div className="si-e893254c">
                🏢 {q.enterpriseName}{q.groupName ? ` › ${q.groupName}` : ''}
              </div>
            )}
            {(q.referralId || (q as any).referral_id) && (
              <div className="si-fd4f18cf">
                {t('hospitalWorkflow.queueUi.referred')}
              </div>
            )}
            {q.reason && <div className="si-aff656fd">{q.reason}</div>}
            {/* Check-in time */}
            <div className="si-c992365a">{t('hospitalWorkflow.queueUi.checkedIn')} {formatDateTime(q.checked_in_at)}</div>
            {(q as any).medication_status && (() => {
              const ms = (q as any).medication_status
              const medClass = ms.dispensingStatus ? 'is-dispensed' : (ms.reviewStatus === 'approved_for_dispensing' ? 'is-ready' : 'is-pending')
              const label = ms.dispensingStatus
                ? t('hospitalWorkflow.medicationDispensed')
                : ms.reviewStatus === 'approved_for_dispensing'
                  ? t('hospitalWorkflow.medicationReady')
                  : t('hospitalWorkflow.medicationPendingReview')
              return (
                <div className={`hw-med-status ${medClass}`}>
                  💊 {label}{ms.pharmacyName ? ` - ${ms.pharmacyName}` : ''}
                </div>
              )
            })()}
          </div>
          <span className={`hw-priority-badge pri-${q.priority}`}>{q.priority}</span>
          <span className="si-9e05cc79">{(q.status || '').replace(/_/g, ' ')}</span>
          {waitingIds?.has(q.id) && <span className="hw-queue-waiting">{t('clinicDesk.queueWaiting')}</span>}
          <div className="si-9f48dfc6">
            {canTriage && q.status === 'waiting' && (
              <button onClick={() => onTriage(q)} className="si-ac0a504f">{t('hospitalWorkflow.triage')}</button>
            )}
            {clinical && ['waiting', 'in_triage'].includes(q.status) && (
              <button onClick={() => onStatusChange(q.id, 'in_examination')} className="si-6a421f43">{t('hospitalWorkflow.startExam')}</button>
            )}
            {clinical && q.status === 'in_examination' && (
              <button onClick={() => onStatusChange(q.id, 'in_treatment')} className="si-d903510c">{t('hospitalWorkflow.treat')}</button>
            )}
            {clinical && q.status !== 'discharged' && q.status !== 'no_show' && (
              <button onClick={() => { if (window.confirm(t('hospitalWorkflow.confirmDischarge', { name: q.animal_name || t('hospitalWorkflow.unknownPatient') }))) onStatusChange(q.id, 'discharged') }} className="si-cf604be4">{t('hospitalWorkflow.discharge')}</button>
            )}
            {onConsent && q.animal_id && !['discharged', 'no_show'].includes(q.status) && (
              <button onClick={() => onConsent(q)} className="si-ac0a504f">✍️ {t('clinicPapers.consent')}</button>
            )}
            {onReceipt && q.animal_id && q.status !== 'no_show' && (
              <button onClick={() => onReceipt(q)} className="si-ac0a504f">🧾 {t('clinicVisits.receipt')}</button>
            )}
            {q.status === 'waiting' && (
              <button onClick={() => onStatusChange(q.id, 'no_show')} className="si-487fb5c6">{t('hospitalWorkflow.noShow')}</button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
