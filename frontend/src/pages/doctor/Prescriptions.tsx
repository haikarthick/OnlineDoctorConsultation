import { withLetterhead, templateFromSettings } from '../../utils/letterhead'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { fetchAllPages } from '../../utils/fetchAllPages'
import React, { useState, useEffect, useCallback } from 'react'
import PharmacyReviewPanel from '../../components/prescription/PharmacyReviewPanel'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../context/SettingsContext'
import apiService from '../../services/api'
import PrescriptionPrintView, { PrescriptionPrintData, PrescriptionTemplate } from '../../components/PrescriptionPrintView'
import '../../styles/modules.css'
import { useAutoRefresh } from '../../hooks/useAutoRefresh'

import { userMessage, serverErrorCode } from '../../utils/userMessage'
import { BottomSheet } from '../../components/mobile/BottomSheet'
import { RxLineWithdrawal, type RxLineWithdrawalData } from '../../components/prescription/RxLineWithdrawal'
import { DateQuick, localIsoDate } from '../../components/mobile/DateQuick'
import ClearHoldSheet from '../../components/treatments/ClearHoldSheet'
import { useMasterData } from '../../context/MasterDataContext'
import { openHoldReadyToClear } from '../../utils/withdrawal'
interface PrescriptionsProps {
  onNavigate: (path: string) => void
}

interface PrescriptionItem {
  id: string
  consultationId?: string
  petOwnerId?: string
  animalId?: string
  animalName?: string
  animalSpecies?: string
  animalBreed?: string
  animalGender?: string
  animalClass?: string
  medications: { name: string; dosage: string; frequency: string; duration: string; route?: string; instructions?: string }[]
  withdrawalLines?: RxLineWithdrawalData[]
  groupName?: string
  groupSpecies?: string
  /** HP-050: the first day the open milk / egg hold may be cleared (last dose + the admin minimum). */
  milkClearFrom?: string
  /** False when the vet's access to the animal has ended (the clear route would refuse). */
  milkMayClear?: boolean
  /** HP-050: who cleared the open hold, and on which vet's word (listed for the vet who wrote it). */
  milkHoldClearedOn?: string | null
  milkClearedByName?: string | null
  milkClearVetName?: string | null
  instructions?: string
  validUntil?: string
  isActive: boolean
  createdAt: string
  petOwnerName?: string
  vetName?: string
  diagnosis?: string
  // Pharmacy fields
  reviewStatus?: string
  isNetworkCoordinated?: boolean
  pharmacyName?: string
  reviewedAt?: string
  reviewNotes?: string
  dispensingStatus?: string
  dispensedAt?: string
  dispensingMethod?: string
}

const Prescriptions: React.FC<PrescriptionsProps> = ({ onNavigate }) => {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { formatDate } = useSettings()
  const [prescriptions, setPrescriptions] = useState<PrescriptionItem[]>([])
  const [filtered, setFiltered] = useState<PrescriptionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [deactivating, setDeactivating] = useState<string | null>(null)
  const { farmMaster } = useMasterData()
  const produceOfSpecies = (code?: string): 'milk' | 'eggs' | 'both' => {
    const sp = farmMaster.species.find(s => s.code === code)
    return sp?.producesMilk && !sp.producesEggs ? 'milk' : sp?.producesEggs && !sp.producesMilk ? 'eggs' : 'both'
  }
  // The server waits for the longest marked line's last dose, so the button does too (never a button that always refuses).
  const openHoldReady = (rx: PrescriptionItem) => rx.milkMayClear !== false && openHoldReadyToClear(rx.withdrawalLines, localIsoDate(), rx.milkClearFrom)
  const openHoldNoAccess = (rx: PrescriptionItem) => rx.milkMayClear === false
  const openHoldWaits = (rx: PrescriptionItem) => !!rx.milkClearFrom && rx.milkClearFrom > localIsoDate() && !openHoldReady(rx)
  // HP-050: the prescribing vet clears a "not for milking or laying animals" hold from here once they say it is safe.
  const [clearingRx, setClearingRx] = useState<PrescriptionItem | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  // Print view state
  const [printData, setPrintData] = useState<PrescriptionPrintData | null>(null)
  const [printTemplate, setPrintTemplate] = useState<PrescriptionTemplate | null>(null)
  const [loadingPrint, setLoadingPrint] = useState<string | null>(null)

  const isVet = user?.role === 'veterinarian'
  const isAdmin = user?.role === 'admin'

  const loadPrescriptions = useCallback(async () => {
    try {
      setLoading(true)
      setError('')
      // U29: every prescription, not only the first 100.
      const items = await fetchAllPages<PrescriptionItem>((limit, offset) => apiService.getMyPrescriptions({ limit, offset }).then((r: any) => (r?.data?.items || (Array.isArray(r?.data) ? r.data : []))))
      setPrescriptions(items)
    } catch (err: any) {
      setError(userMessage(err, 'prescriptions.failedToLoad'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => { loadPrescriptions() }, [loadPrescriptions])
  useAutoRefresh('prescriptions', loadPrescriptions)

  // Apply search + status filter
  useEffect(() => {
    let result = [...prescriptions]
    if (statusFilter !== 'all') result = result.filter(rx => statusFilter === 'active' ? rx.isActive : !rx.isActive)
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase()
      result = result.filter(rx =>
        rx.medications.some(m => m.name.toLowerCase().includes(q)) ||
        (rx.animalName || '').toLowerCase().includes(q) ||
        (rx.petOwnerName || '').toLowerCase().includes(q) ||
        (rx.vetName || '').toLowerCase().includes(q) ||
        (rx.diagnosis || '').toLowerCase().includes(q)
      )
    }
    setFiltered(result)
  }, [prescriptions, searchTerm, statusFilter])

  // WDR-019: a cancel does not erase doses already given - the server asks "last dose on" first and the sheet below answers it
  const [askLastDose, setAskLastDose] = useState<string | null>(null)
  const [lastDose, setLastDose] = useState(localIsoDate())

  const cancelPrescription = async (id: string, body?: { lastDoseOn?: string | null; noDoseGiven?: boolean }) => {
    try {
      setDeactivating(id)
      await apiService.deactivatePrescription(id, body)
      setPrescriptions(prev => prev.map(rx => rx.id === id ? { ...rx, isActive: false } : rx))
      setAskLastDose(null)
    } catch (err: any) {
      if (serverErrorCode(err) === 'WD_CANCEL_ASK_LAST_DOSE') { setLastDose(localIsoDate()); setAskLastDose(id) }
      else setError(userMessage(err, 'prescriptions.failedToDeactivate'))
    } finally {
      setDeactivating(null)
    }
  }

  const handleDeactivate = async (id: string) => {
    if (!window.confirm(t('prescriptions.confirmDeactivate'))) return
    await cancelPrescription(id)
  }

  const handlePrint = async (rx: PrescriptionItem) => {
    try {
      setLoadingPrint(rx.id)
      // Fetch full prescription details (with vet profile) + template in parallel
      const [fullRx, tpl] = await Promise.all([
        apiService.getPrescription(rx.id),
        apiService.getPrescriptionTemplate(),
      ])
      const rxData = fullRx?.data || fullRx
      const animalDob: string | undefined = rxData?.animalDob
      let animalAge: string | undefined
      if (animalDob) {
        const dob = new Date(animalDob)
        const ageDays = Math.floor((Date.now() - dob.getTime()) / 86400000)
        if (ageDays < 30) animalAge = `${ageDays}d`
        else if (ageDays < 365) animalAge = `${Math.floor(ageDays / 30)}mo`
        else animalAge = `${Math.floor(ageDays / 365)}yr`
      }
      const printPayload: PrescriptionPrintData = {
        id: rxData?.id || rx.id,
        consultationId: rxData?.consultationId || rx.consultationId,
        isActive: rxData?.isActive ?? rx.isActive,
        createdAt: rxData?.createdAt || rx.createdAt,
        validUntil: rxData?.validUntil || rx.validUntil,
        animalName: rxData?.animalName || rx.animalName,
        animalSpecies: rxData?.animalSpecies || rx.animalSpecies,
        animalBreed: rxData?.animalBreed || rx.animalBreed,
        animalAge,
        animalGender: rxData?.animalGender || rx.animalGender,
        animalClass: rxData?.animalClass || rx.animalClass,
        petOwnerName: rxData?.petOwnerName || rx.petOwnerName,
        vetName: rxData?.vetName || rx.vetName,
        vetLicense: rxData?.vetLicense,
        vetSpecialization: Array.isArray(rxData?.vetSpecializations) ? rxData.vetSpecializations[0] : rxData?.vetSpecializations,
        vetQualifications: Array.isArray(rxData?.vetQualifications) ? rxData.vetQualifications.join(', ') : rxData?.vetQualifications,
        vetClinicName: rxData?.vetClinicName,
        diagnosis: rxData?.diagnosis || rx.diagnosis,
        chiefComplaints: rxData?.chiefComplaints,
        instructions: rxData?.instructions || rx.instructions,
        medications: (rxData?.medications || rx.medications).map((m: any, idx: number) => ({
          name: m.name,
          dosage: m.dosage,
          frequency: m.frequency,
          duration: m.duration,
          route: m.route,
          instructions: m.instructions,
          withdrawal: (rxData?.withdrawalLines || rx.withdrawalLines || [])[idx],
        })),
        isNetworkCoordinated: rx.isNetworkCoordinated,
        pharmacyName: rx.pharmacyName,
        reviewStatus: rx.reviewStatus,
      }
      const template: PrescriptionTemplate = templateFromSettings(tpl)
      setPrintTemplate(withLetterhead(template, rxData?.letterhead))
      setPrintData(printPayload)
    } catch (err: any) {
      setError(userMessage(err, 'prescriptions.failedToPrint'))
    } finally {
      setLoadingPrint(null)
    }
  }

  return (
    <div className="module-page">
      {/* Print view modal */}
      {printData && printTemplate && (
        <PrescriptionPrintView
          prescription={printData}
          template={printTemplate}
          onClose={() => { setPrintData(null); setPrintTemplate(null) }}
        />
      )}

      <ClearHoldSheet
        target={clearingRx ? { medicine: clearingRx.medications.filter((_, i) => clearingRx.withdrawalLines?.[i]?.milkOpen).map(m => m.name).join(', '), name: clearingRx.animalName || clearingRx.groupName || '', produce: produceOfSpecies(clearingRx.animalSpecies || clearingRx.groupSpecies) } : null}
        defaultVetName={[user?.firstName, user?.lastName].filter(Boolean).join(' ')}
        asVet
        onClose={() => setClearingRx(null)}
        onConfirm={async ev => { if (!clearingRx) return; await apiService.clearPrescriptionMilkHold(clearingRx.id, ev); setClearingRx(null); void loadPrescriptions() }} />

      <BottomSheet open={!!askLastDose} title={t('withdrawal.cancelTitle')} onClose={() => setAskLastDose(null)}>
        <p className="wd-hint">{t('serverMessages.WD_CANCEL_ASK_LAST_DOSE')}</p>
        <DateQuick label={t('withdrawal.lastDoseOn')} value={lastDose} onChange={setLastDose} />
        <button type="button" className="btn btn-primary nutri-wide-btn" disabled={!!deactivating} onClick={() => askLastDose && void cancelPrescription(askLastDose, { lastDoseOn: lastDose })} {...viewOnlyLock()}>{t('withdrawal.cancelWithDate')}</button>
        <button type="button" className="btn btn-outline nutri-wide-btn" disabled={!!deactivating} onClick={() => askLastDose && void cancelPrescription(askLastDose, { noDoseGiven: true })} {...viewOnlyLock()}>{t('withdrawal.cancelNoDose')}</button>
        <button type="button" className="btn btn-secondary nutri-wide-btn" onClick={() => setAskLastDose(null)}>{t('withdrawal.cancelBack')}</button>
      </BottomSheet>

      <div className="module-header">
        <div>
          <h1>💊 {t('prescriptions.title')}</h1>
          <p>{isVet || isAdmin ? t('prescriptions.vetSubtitle') : t('prescriptions.ownerSubtitle')}</p>
        </div>
        {(isVet || isAdmin) && (
          <button className="module-btn primary" onClick={() => onNavigate('/doctor/prescriptions/new')}>
            + {t('prescriptions.writePrescription')}
          </button>
        )}
      </div>

      {/* Search + Filter bar */}
      <div className="module-form-row si-7e63ec4f">
        <input
          className="module-input"
          placeholder={t('prescriptions.searchPlaceholder')}
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
        />
        <select
          className="module-input si-61658cb1"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
         
        >
          <option value="all">{t('prescriptions.filterAll')}</option>
          <option value="active">{t('prescriptions.filterActive')}</option>
          <option value="inactive">{t('prescriptions.filterInactive')}</option>
        </select>
      </div>

      {error && (
        <div className="module-alert error si-7e63ec4f">
          {error}
          <button className="module-alert-close" onClick={() => setError('')}>✕</button>
        </div>
      )}

      {loading ? (
        <div className="loading-container"><div className="loading-spinner" /><p>{t('prescriptions.loadingPrescriptions')}</p></div>
      ) : filtered.length === 0 ? (
        <div className="si-71785fd4">
          <div className="si-aea35a6f">💊</div>
          <h2>{prescriptions.length === 0 ? t('prescriptions.noPrescriptionsYet') : t('prescriptions.noMatchingPrescriptions')}</h2>
          <p>{isVet || isAdmin ? t('prescriptions.vetEmptyMessage') : t('prescriptions.ownerEmptyMessage')}</p>
          {(isVet || isAdmin) && prescriptions.length === 0 && (
            <button className="module-btn primary si-b0aee75b" onClick={() => onNavigate('/doctor/prescriptions/new')}>
              {t('prescriptions.writeAPrescription')}
            </button>
          )}
        </div>
      ) : (
        <div className="si-e295240a">
          <p className="si-baf5210b">
            {t('prescriptions.showing', { count: filtered.length, total: prescriptions.length })}
          </p>
          {filtered.map(rx => (
            <div key={rx.id} className="card" style={{ borderLeft: rx.isActive ? '4px solid #10b981' : '4px solid #9ca3af' }}>
              <div className="card-body si-95d82b41">

                {/* Header row */}
                <div className="si-9133fe98">
                  <div>
                    <h3 className="si-36330245">
                      💊 {rx.medications.map(m => m.name).join(', ')}
                    </h3>
                    <div className="si-7240d631">
                      {rx.animalName && (
                        <span className="si-e18fdbc5">
                          🐾 {rx.animalName}
                          {rx.animalSpecies && ` (${rx.animalSpecies}${rx.animalBreed ? ', ' + rx.animalBreed : ''})`}
                        </span>
                      )}
                      {isVet || isAdmin ? (
                        rx.petOwnerName && <span className="si-c3b93ebb">👤 {rx.petOwnerName}</span>
                      ) : (
                        rx.vetName && <span className="si-c3b93ebb">{t('prescriptions.ui.dr', { name: rx.vetName })}</span>
                      )}
                      {rx.diagnosis && (
                        <span className="si-c7510bed">🩺 {rx.diagnosis}</span>
                      )}
                    </div>
                    <p className="si-08ee63ed">
                      {t('prescriptions.created')}: {formatDate(rx.createdAt)}
                      {rx.validUntil && ` • ${t('prescriptions.validUntil')}: ${formatDate(rx.validUntil)}`}
                    </p>
                  </div>
                  <div className="si-ef8e09e5">
                    <span style={{
                      padding: '4px 10px', borderRadius: 12, fontSize: 12, fontWeight: 600,
                      background: rx.isActive ? '#d1fae5' : '#f3f4f6',
                      color: rx.isActive ? '#065f46' : '#6b7280'
                    }}>
                      {rx.isActive ? t('prescriptions.active') : t('prescriptions.inactive')}
                    </span>
                    {/* Pharmacy status badge */}
                    {rx.isNetworkCoordinated && rx.reviewStatus && (() => {
                      // Simplified labels for pet owner, full labels for vet/admin
                      const isOwner = !isVet && !isAdmin
                      const statusMap: Record<string, { label: string; bg: string; color: string }> = {
                        pending_review:          { label: isOwner ? t('prescriptions.pharmacy.sentToPharmacy') : `⏳ ${t('prescriptions.pharmacy.pendingReview')}`, bg: '#fff3e0', color: '#e65100' },
                        approved_for_dispensing: { label: isOwner ? t('prescriptions.pharmacy.readyForPickup') : `✅ ${t('prescriptions.pharmacy.approvedForDispensing')}`, bg: '#e8f5e9', color: '#2e7d32' },
                        dispensed:               { label: isOwner ? (rx.dispensingMethod === 'home_delivery' ? `🚚 ${t('prescriptions.pharmacy.outForDelivery')}` : `✓ ${t('prescriptions.pharmacy.dispensed')}`) : `💊 ${t('prescriptions.pharmacy.dispensed')}`, bg: '#e3f2fd', color: '#1565c0' },
                        rejected:                { label: isOwner ? `⚠️ ${t('prescriptions.pharmacy.issueContactVet')}` : `❌ ${t('prescriptions.pharmacy.rejected')}`, bg: '#ffebee', color: '#c62828' },
                        needs_clarification:     { label: isOwner ? `⏳ ${t('prescriptions.pharmacy.pendingUpdate')}` : `❓ ${t('prescriptions.pharmacy.needsClarification')}`, bg: '#fff8e1', color: '#f57f17' },
                      }
                      const statusInfo = statusMap[rx.reviewStatus]
                      if (!statusInfo) return null
                      return (
                        <span style={{ padding: '4px 10px', borderRadius: 12, fontSize: 12, fontWeight: 600, background: statusInfo.bg, color: statusInfo.color }}>
                          {statusInfo.label}
                          {rx.pharmacyName && <small className="si-85beb1f8"> · {rx.pharmacyName}</small>}
                        </span>
                      )
                    })()}
                    {/* Rejection reason for vet */}
                    {(isVet || isAdmin) && rx.isNetworkCoordinated && rx.reviewStatus && rx.reviewStatus !== 'pending_review' && (
                      <PharmacyReviewPanel prescriptionId={rx.id} />
                    )}
                    <button
                      className="btn btn-outline si-3557c289"
                     
                      disabled={loadingPrint === rx.id}
                      onClick={() => handlePrint(rx)}
                      title={t('prescriptions.printPrescription')}
                    >
                      {loadingPrint === rx.id ? '...' : `🖨 ${t('prescriptions.print')}`}
                    </button>
                    {rx.consultationId && (
                      <button className="btn btn-outline si-10e9d421"
                        onClick={() => onNavigate(isVet || isAdmin ? `/doctor/consultation-room/${rx.consultationId}` : `/video-consultation/${rx.consultationId}`)}>
                        {t('prescriptions.viewConsultation')}
                      </button>
                    )}
                    {(isVet || isAdmin) && openHoldReady(rx) && (
                      <button type="button" className="btn btn-outline si-45f0a758" data-testid="rx-clear-milk-hold" onClick={() => setClearingRx(rx)} {...viewOnlyLock()}>
                        {t('withdrawal.clearMilkHold')}
                      </button>
                    )}
                    {rx.milkHoldClearedOn && (rx.milkClearedByName || rx.milkClearVetName) && (
                      <p className="wd-hint" data-testid="rx-cleared-by">{[rx.milkClearedByName && t('withdrawal.clearedBy', { name: rx.milkClearedByName }), rx.milkClearVetName && t('withdrawal.clearedVet', { vet: rx.milkClearVetName })].filter(Boolean).join(', ')}</p>
                    )}
                    {isVet && openHoldNoAccess(rx) && (
                      <p className="wd-hint" role="note" data-testid="rx-clear-no-access">{t('withdrawal.clearVetNoAccess')}</p>
                    )}
                    {(isVet || isAdmin) && !openHoldNoAccess(rx) && openHoldWaits(rx) && (
                      <p className="wd-hint" role="note" data-testid="rx-clear-from">{t('withdrawal.clearFrom', { date: formatDate(rx.milkClearFrom as string) })}</p>
                    )}
                    {(isVet || isAdmin) && rx.isActive && (
                      <button
                        className="btn btn-outline si-45f0a758"
                       
                        disabled={deactivating === rx.id}
                        onClick={() => handleDeactivate(rx.id)}
                      >
                        {deactivating === rx.id ? '...' : t('prescriptions.deactivate')}
                      </button>
                    )}
                  </div>
                </div>

                {/* Medications */}
                <div className="si-10e52e93">
                  {rx.medications.map((med, i) => (
                    <div key={i} className="si-2b2ac1e4">
                      <strong>{med.name}</strong> - {med.dosage} • {med.frequency}
                      {med.duration && ` • ${med.duration}`}
                      {med.instructions && <span className="si-23033f05"> ({med.instructions})</span>}
                      <RxLineWithdrawal w={rx.withdrawalLines?.[i]} />
                    </div>
                  ))}
                </div>

                {rx.instructions && (
                  <p className="si-e6856d50">
                    📝 {rx.instructions}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default Prescriptions
