import { useState, useEffect, useCallback } from 'react'
import DeskFamilyNumbersSheet from '../components/familyNumbers/DeskFamilyNumbersSheet'
import WorkingPracticePicker from '../components/practice/WorkingPracticePicker'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../context/SettingsContext'
import { vetHospitalApi } from '../services/api/vetHospitalApi'
import apiService from '../services/api'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useMasterData } from '../context/MasterDataContext'
import { useSpeciesCategories } from '../hooks/useFarmProfile'
import { TRIAGE_LEVELS } from '../components/hospitalWorkflow/hospitalWorkflowShared'
import type { WalkInForm } from '../components/hospitalWorkflow/WalkInRegisterForm'
import QueueStatsTiles from '../components/hospitalWorkflow/QueueStatsTiles'
import DrugRegisterTab from '../components/clinicPapers/DrugRegisterTab'
import StockTab from '../components/clinicStock/StockTab'
import ConsentSheet from '../components/clinicPapers/ConsentSheet'
import ClinicMoneyTab from '../components/clinicVisits/ClinicMoneyTab'
import type { ReceiptFor } from '../components/clinicVisits/ReceiptForm'
import DeskAppointments from '../components/clinicDesk/DeskAppointments'
import QueueList from '../components/hospitalWorkflow/QueueList'
import CheckInModal from '../components/hospitalWorkflow/CheckInModal'
import TriageModal from '../components/hospitalWorkflow/TriageModal'
import WorkflowStatsGrid from '../components/hospitalWorkflow/WorkflowStatsGrid'
import StagePipelineFilter from '../components/hospitalWorkflow/StagePipelineFilter'
import CasesList from '../components/hospitalWorkflow/CasesList'
import CaseDetailModal from '../components/hospitalWorkflow/CaseDetailModal'
import TransitionModal from '../components/hospitalWorkflow/TransitionModal'
import NewCaseModal from '../components/hospitalWorkflow/NewCaseModal'
import ReferralsList from '../components/hospitalWorkflow/ReferralsList'
import NewReferralModal from '../components/hospitalWorkflow/NewReferralModal'

import { userMessage } from '../utils/userMessage'
import { useFarmOutbox } from '../hooks/useFarmOutbox'
import { FarmOutboxBanner } from '../components/farmRecords/FarmOutboxBanner'
import { businessToday } from '../utils/businessDate'
import { EditFieldsSheet, textOrEmpty, type SheetField } from '../components/mobile/RowActions'
import { PRIORITIES } from '../components/hospitalWorkflow/hospitalWorkflowShared'
import { fieldText } from '../utils/recordForm'
export default function HospitalWorkflow() {
  const { t } = useTranslation()
  const { formatDateTime } = useSettings()
  const { breedsForSpecies, breedLabel, classTermsForSpecies, findClassTerm, earTagSpecies, speciesLabel, resolveLabel } = useMasterData()
  const speciesCategories = useSpeciesCategories()

  const [tab, setTab] = useState<'queue' | 'money' | 'stock' | 'register' | 'workflow' | 'referrals'>(() => (new URLSearchParams(window.location.search).get('tab') === 'stock' ? 'stock' : 'queue'))
  const [consentFor, setConsentFor] = useState<{ id: string; name: string; ownerName?: string } | null>(null)
  const [receiptFor, setReceiptFor] = useState<ReceiptFor | null>(null)
  const [hospitalId, setHospitalId] = useState('')
  const [hospitals, setHospitals] = useState<any[]>([])

  // Queue state
  const [queue, setQueue] = useState<any[]>([])
  const [queueStats, setQueueStats] = useState<any>(null)
  const [showCheckIn, setShowCheckIn] = useState(false)
  const [checkInForm, setCheckInForm] = useState({ reason: '', priority: 'normal', animalId: '', ownerId: '' })
  const [checkInError, setCheckInError] = useState('')
  const [checkInSubmitting, setCheckInSubmitting] = useState(false)
  const [queueStatusFilter, setQueueStatusFilter] = useState<string>('')  // for clickable stat tiles

  // Workflow state
  const [cases, setCases] = useState<any[]>([])
  const [dashboard, setDashboard] = useState<any>(null)
  const [stageFilter, setStageFilter] = useState('')
  const [selectedCase, setSelectedCase] = useState<any>(null)
  const [editingCase, setEditingCase] = useState<any>(null)
  const [showNewCase, setShowNewCase] = useState(false)
  const [caseForm, setCaseForm] = useState({ chiefComplaint: '', priority: 'normal', animalId: '', ownerId: '' })

  // Referral state
  const [referrals, setReferrals] = useState<any[]>([])
  const [showNewReferral, setShowNewReferral] = useState(false)
  const [referralForm, setReferralForm] = useState({ reason: '', specialtyNeeded: '', priority: 'normal', clinicalNotes: '' })
  const [selectedToVet, setSelectedToVet] = useState<any>(null)
  const [referralError, setReferralError] = useState('')
  const [referralSubmitting, setReferralSubmitting] = useState(false)

  // Triage modal
  const [triageTarget, setTriageTarget] = useState<any>(null)
  const [triageForm, setTriageForm] = useState({ triageLevel: 3, triageNotes: '' })

  // Transition modal
  const [transTarget, setTransTarget] = useState<any>(null)
  const [transStage, setTransStage] = useState('')
  const [transNotes, setTransNotes] = useState('')

  // Animal selections for modals
  const [checkInAnimal, setCheckInAnimal] = useState<any>(null)
  const [caseAnimal, setCaseAnimal] = useState<any>(null)
  const [referralAnimal, setReferralAnimal] = useState<any>(null)
  // Medical summary for case detail
  const [caseMedicalSummary, setCaseMedicalSummary] = useState<any>(null)

  // Walk-in patient registration (within check-in modal)
  const [checkInMode, setCheckInMode] = useState<'search' | 'register'>('search')
  const [ownerFor, setOwnerFor] = useState<any | null>(null) // an emergency animal whose owner the desk is naming (VPR-055)
  const [numbersFor, setNumbersFor] = useState<any | null>(null) // a family this desk registered: its numbers (VPR-045, 047)
  const [walkInForm, setWalkInForm] = useState<WalkInForm>({
    ownerName: '', ownerPhone: '', ownerEmail: '', ownerAddress: '',
    animalName: '', animalSpecies: '', animalBreed: '',
    animalGender: '', animalClass: '', animalDob: '', animalWeight: '',
    animalColor: '', animalMicrochipId: '', animalRegistrationNumber: '',
    animalIsNeutered: null, animalMedicalNotes: '',
    animalInsuranceProvider: '', animalInsurancePolicyNumber: '', animalInsuranceExpiry: '',
    animalEarTagId: '', animalCustomBreed: '',
  })
  const [walkInPhotoFile, setWalkInPhotoFile] = useState<File | null>(null)
  const [walkInPhotoPreview, setWalkInPhotoPreview] = useState<string>('')
  const [walkInRegistering, setWalkInRegistering] = useState(false)
  const [walkInError, setWalkInError] = useState('')

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [queueNote, setQueueNote] = useState('')

  // Derived: current hospital's network ID (for walk-in registration)
  const currentHospital = hospitals.find(h => h.id === hospitalId)
  const networkId: string | null = currentHospital?.branchNetworkId || null
  // A receptionist or other non-vet runs the desk: cases and referrals are the vets' (the server refuses them too).
  // Receipts belong to a clinic outside a network; hospitals in a network keep their own billing.
  const standalone = !!currentHospital && !networkId && !currentHospital.isNetworkBranch
  // A clinic that has since joined a network keeps its own receipts, papers and stock to read (VPR-115); new work is the network desk's.
  const history = !standalone && !!currentHospital?.clinicHistory
  const clinicTabs = standalone || history
  const mayOpen = (x: string) => (x === 'queue' ? true : x === 'money' || x === 'stock' ? clinicTabs : x === 'register' ? clinicTabs && currentHospital?.clinical !== false : currentHospital?.clinical !== false)
  const tabs = (['queue', 'money', 'stock', 'register', 'workflow', 'referrals'] as const).filter(mayOpen)
  useEffect(() => { setTab(cur => (mayOpen(cur) ? cur : 'queue')) }, [currentHospital?.clinical, standalone, history]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load hospitals
  useEffect(() => {
    (async () => {
      try {
        const list = await vetHospitalApi.listMyHospitals()
        setHospitals(list || [])
        if (list.length > 0) setHospitalId(list[0].id)
      } catch (err: any) {
        console.error('Failed to load hospitals:', err)
        setLoadError(userMessage(err))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  // Load data when hospital changes
  const loadQueue = useCallback(async () => {
    if (!hospitalId) return
    try {
      const [q, s] = await Promise.all([
        apiService.getQueue(hospitalId),
        apiService.getQueueStats(hospitalId),
      ])
      setQueue(q.data || [])
      setQueueStats(s.data || null)
    } catch (err: any) {
      console.error('Failed to load queue:', err)
      setLoadError(userMessage(err))
    }
  }, [hospitalId])
  // Queue steps tapped without signal wait here and go when it returns (VPR-106); only this clinic's are shown.
  const queueOutbox = useFarmOutbox(() => { setQueueNote(t('farmRecords.outbox.sent')); void loadQueue() })
  const queueWaiting = queueOutbox.items.filter(i => i.kind === 'queueStatus' && (i.payload as { hospitalId?: string }).hospitalId === hospitalId)

  const loadWorkflow = useCallback(async () => {
    if (!hospitalId) return
    try {
      const [c, d] = await Promise.all([
        apiService.listWorkflowCases(hospitalId, stageFilter ? { stage: stageFilter } : undefined),
        apiService.getWorkflowDashboard(hospitalId),
      ])
      setCases(c.data || [])
      setDashboard(d.data || null)
    } catch (err: any) {
      setLoadError(userMessage(err, 'common.failedToLoad'))
    }
  }, [hospitalId, stageFilter])

  const loadReferrals = useCallback(async () => {
    if (!hospitalId) return
    try {
      const r = await apiService.listReferrals(hospitalId)
      setReferrals(r.data || [])
    } catch (err: any) {
      setLoadError(userMessage(err, 'common.failedToLoad'))
    }
  }, [hospitalId])

  useEffect(() => {
    if (!hospitalId) return
    setLoading(true)
    Promise.all([loadQueue(), loadWorkflow(), loadReferrals()]).finally(() => setLoading(false))
  }, [hospitalId, loadQueue, loadWorkflow, loadReferrals])

  const refreshWorkflow = useCallback(() => { Promise.all([loadQueue(), loadWorkflow(), loadReferrals()]) }, [loadQueue, loadWorkflow, loadReferrals])
  useAutoRefresh('workflow', refreshWorkflow)

  // Actions
  function closeCheckInModal() {
    setShowCheckIn(false)
    setCheckInAnimal(null)
    setCheckInError('')
    setCheckInMode('search')
    setWalkInForm({ ownerName: '', ownerPhone: '', ownerEmail: '', ownerAddress: '', animalName: '', animalSpecies: '', animalBreed: '', animalCustomBreed: '', animalGender: '', animalClass: '', animalDob: '', animalWeight: '', animalColor: '', animalMicrochipId: '', animalRegistrationNumber: '', animalIsNeutered: null, animalMedicalNotes: '', animalInsuranceProvider: '', animalInsurancePolicyNumber: '', animalInsuranceExpiry: '', animalEarTagId: '' })
    setWalkInPhotoFile(null)
    setWalkInPhotoPreview('')
    setWalkInError('')
  }

  async function handleCheckIn() {
    if (!hospitalId || !checkInAnimal) return
    setCheckInError('')
    setCheckInSubmitting(true)
    try {
      await apiService.checkInToQueue(hospitalId, {
        ...checkInForm,
        animalId: checkInAnimal.id,
        ownerId: checkInAnimal.owner_id,
      })
      closeCheckInModal()
      setCheckInForm({ reason: '', priority: 'normal', animalId: '', ownerId: '' })
      loadQueue()
    } catch (err: any) {
      setCheckInError(userMessage(err))
    }
    setCheckInSubmitting(false)
  }

  async function handleWalkInRegister() {
    if (!hospitalId) return
    const { ownerName, animalName, animalSpecies } = walkInForm
    const emergency = !networkId && !!walkInForm.emergency
    if ((!emergency && !ownerName.trim()) || !animalName.trim() || !animalSpecies.trim()) {
      setWalkInError(t(emergency ? 'hospitalWorkflow.walkIn.emergencyRequired' : 'hospitalWorkflow.walkIn.requiredFields'))
      return
    }
    if (!emergency && !walkInForm.noEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(walkInForm.ownerEmail.trim())) {
      setWalkInError(t('hospitalWorkflow.walkIn.emailNeeded'))
      return
    }
    setWalkInError('')
    setWalkInRegistering(true)
    try {
      // Convert photo to base64 if provided
      let animalAvatarUrl: string | undefined
      if (walkInPhotoFile) {
        animalAvatarUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result as string)
          reader.onerror = reject
          reader.readAsDataURL(walkInPhotoFile)
        })
      }

      const commonAnimalData = {
        animalName: walkInForm.animalName.trim(),
        animalSpecies: walkInForm.animalSpecies.trim(),
        animalBreed: (walkInForm.animalBreed === 'Other' ? walkInForm.animalCustomBreed.trim() : walkInForm.animalBreed.trim()) || undefined,
        animalGender: walkInForm.animalGender || undefined,
        animalClass: walkInForm.animalClass || undefined,
        animalDob: walkInForm.animalDob || undefined,
        animalWeight: walkInForm.animalWeight ? parseFloat(walkInForm.animalWeight) : undefined,
        animalColor: walkInForm.animalColor.trim() || undefined,
        animalMicrochipId: walkInForm.animalMicrochipId.trim() || undefined,
        animalRegistrationNumber: walkInForm.animalRegistrationNumber.trim() || undefined,
        animalIsNeutered: walkInForm.animalIsNeutered,
        animalMedicalNotes: walkInForm.animalMedicalNotes.trim() || undefined,
        animalAvatarUrl,
        animalInsuranceProvider: walkInForm.animalInsuranceProvider.trim() || undefined,
        animalInsurancePolicyNumber: walkInForm.animalInsurancePolicyNumber.trim() || undefined,
        animalInsuranceExpiry: walkInForm.animalInsuranceExpiry || undefined,
        animalEarTagId: walkInForm.animalEarTagId.trim() || undefined,
      }

      let registered: { animalId: string; ownerId?: string; patientId?: string; networkPatientId?: string }
      if (networkId) {
        const res = await apiService.registerWalkInPatientDirect(networkId, {
          hospitalId,
          patientName: walkInForm.ownerName.trim(),
          patientPhone: walkInForm.ownerPhone.trim() || undefined,
          patientEmail: walkInForm.ownerEmail.trim() || undefined,
          patientAddress: walkInForm.ownerAddress.trim() || undefined,
          reasonForVisit: checkInForm.reason.trim() || undefined,
          ...commonAnimalData,
        })
        registered = res.data
      } else {
        const res = await apiService.registerWalkInStandalone(hospitalId, {
          emergency: emergency || undefined,
          patientName: walkInForm.ownerName.trim(),
          patientPhone: walkInForm.ownerPhone.trim() || undefined,
          patientEmail: walkInForm.ownerEmail.trim() || undefined,
          patientAddress: walkInForm.ownerAddress.trim() || undefined,
          ...commonAnimalData,
        })
        registered = res.data
      }
      // Auto-select the newly registered animal for check-in
      const nameParts = walkInForm.ownerName.trim().split(/\s+/)
      setCheckInAnimal({
        id: registered.animalId,
        owner_id: registered.ownerId || registered.patientId || '',
        name: walkInForm.animalName.trim(),
        species: walkInForm.animalSpecies.trim(),
        breed: walkInForm.animalBreed.trim() || '',
        owner_first_name: nameParts[0],
        owner_last_name: nameParts.length > 1 ? nameParts.slice(1).join(' ') : '',
        owner_phone: walkInForm.ownerPhone.trim() || '',
        networkPatientId: registered.networkPatientId,
        avatar_url: animalAvatarUrl,
      })
      setCheckInMode('search')
      setWalkInForm({ ownerName: '', ownerPhone: '', ownerEmail: '', ownerAddress: '', animalName: '', animalSpecies: '', animalBreed: '', animalCustomBreed: '', animalGender: '', animalClass: '', animalDob: '', animalWeight: '', animalColor: '', animalMicrochipId: '', animalRegistrationNumber: '', animalIsNeutered: null, animalMedicalNotes: '', animalInsuranceProvider: '', animalInsurancePolicyNumber: '', animalInsuranceExpiry: '', animalEarTagId: '' })
      setWalkInPhotoFile(null)
      setWalkInPhotoPreview('')
    } catch (err: any) {
      setWalkInError(userMessage(err, 'hospitalWorkflow.walkIn.registerFailed'))
    }
    setWalkInRegistering(false)
  }

  async function handleTriage() {
    if (!triageTarget) return
    try {
      const priority = TRIAGE_LEVELS[triageForm.triageLevel]?.priority || 'normal'
      await apiService.triagePatient(triageTarget.id, { ...triageForm, priority })
      setTriageTarget(null)
      setTriageForm({ triageLevel: 3, triageNotes: '' })
      loadQueue()
    } catch (err) { setLoadError(userMessage(err)) }
  }

  async function handleQueueStatus(id: string, status: string) {
    setQueueNote('')
    try {
      await apiService.updateQueueStatus(id, status)
      loadQueue()
    } catch (err) {
      // No answer at all (no signal): the step waits on this phone and the card moves on now (VPR-106).
      if (!(err as { response?: unknown })?.response) {
        const q = queue.find(x => x.id === id)
        queueOutbox.add({ kind: 'queueStatus', payload: { hospitalId, queueId: id, status, day: businessToday() }, label: `${q?.animal_name || q?.owner_name || ''} - ${status.replace(/_/g, ' ')}` })
        setQueue(prev => prev.map(x => (x.id === id ? { ...x, status } : x)))
        setQueueNote(t('clinicDesk.queueSaved'))
      } else setLoadError(userMessage(err))
    }
  }

  async function handleCreateCase() {
    if (!hospitalId || !caseAnimal) return
    try {
      await apiService.createWorkflowCase(hospitalId, {
        ...caseForm,
        animalId: caseAnimal.id,
        ownerId: caseAnimal.owner_id,
      })
      setShowNewCase(false)
      setCaseForm({ chiefComplaint: '', priority: 'normal', animalId: '', ownerId: '' })
      setCaseAnimal(null)
      loadWorkflow()
    } catch (err) { setLoadError(userMessage(err)) }
  }

  async function handleTransition() {
    if (!transTarget) return
    try {
      await apiService.transitionWorkflowStage(transTarget.id, transStage, transNotes)
      setTransTarget(null)
      setTransNotes('')
      setSelectedCase(null)
      loadWorkflow()
    } catch (err) { setLoadError(userMessage(err)) }
  }

  async function handleCreateReferral() {
    if (!hospitalId || !selectedToVet || !referralForm.reason.trim()) return
    setReferralError('')
    setReferralSubmitting(true)
    try {
      await apiService.createReferral(hospitalId, {
        toVetId: selectedToVet.id,
        ...referralForm,
        ...(referralAnimal ? { animalId: referralAnimal.id } : {}),
      })
      setShowNewReferral(false)
      setReferralForm({ reason: '', specialtyNeeded: '', priority: 'normal', clinicalNotes: '' })
      setSelectedToVet(null)
      setReferralAnimal(null)
      loadReferrals()
    } catch (err: any) {
      setReferralError(userMessage(err))
    }
    setReferralSubmitting(false)
  }

  async function handleReferralAction(id: string, status: string) {
    try {
      await apiService.updateReferralStatus(id, status)
      loadReferrals()
    } catch (err) { setLoadError(userMessage(err)) }
  }

  async function loadCaseDetail(id: string) {
    try {
      const res = await apiService.getWorkflowCaseDetail(id)
      const caseData = res.data || null
      setSelectedCase(caseData)
      // Load medical summary for the linked animal
      if (caseData?.animal_id) {
        try {
          const medRes = await apiService.getAnimalMedicalSummary(caseData.animal_id)
          setCaseMedicalSummary(medRes.data || null)
        } catch { setCaseMedicalSummary(null) }
      } else {
        setCaseMedicalSummary(null)
      }
    } catch (err) { setLoadError(userMessage(err)) }
  }

  if (loading && !hospitalId) {
    return <div className="module-page si-102b95ff"><div className="spinner" /></div>
  }

  // Derived helpers for walk-in form (extracted to avoid duplication)
  const walkInFormValid = (walkInForm.ownerName.trim() !== '' || (!networkId && !!walkInForm.emergency)) && walkInForm.animalName.trim() !== '' && walkInForm.animalSpecies.trim() !== ''
  function openRegisterMode() { setCheckInMode('register'); setWalkInError('') }

  if (!loading && hospitals.length === 0) {
    return (
      <div className="module-page si-5cec5e87">
        <h1 className="si-1bc3a9fe">🏥 {t('hospitalWorkflow.title')}</h1>
        <p className="si-1b6d639e">{t('hospitalWorkflow.subtitle')}</p>
        {loadError && (
          <div className="module-alert error si-b0aee75b">
            <span>⚠️ {loadError}</span>
            <button onClick={() => setLoadError('')} className="si-7b1cae98">✕</button>
          </div>
        )}
        <div className="si-9b5ce7ea">
          <div className="si-aea35a6f">🏥</div>
          <h2 className="si-f16caa7b">{t('hospitalWorkflow.noHospitals', 'No Hospital Assigned')}</h2>
          <p className="si-8160408e">
            {t('hospitalWorkflow.noHospitalsDesc', 'You are not currently assigned to any hospital. Please contact your network administrator to get assigned to a branch hospital.')}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="module-page si-5cec5e87">
      {loadError && (
        <div className="module-alert error si-7e63ec4f">
          <span>⚠️ {loadError}</span>
          <button onClick={() => setLoadError('')} className="si-7b1cae98">✕</button>
        </div>
      )}
      <div className="si-a307e2db">
        <div>
          <h1 className="si-1bc3a9fe">🏥 {t('hospitalWorkflow.title')}</h1>
          <p className="si-d078dad1">{t('hospitalWorkflow.subtitle')}</p>
        </div>
        {hospitals.length > 1 && (
          <select value={hospitalId} onChange={e => setHospitalId(e.target.value)}
            className="si-89cf1ca1">
            {hospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        )}
      </div>
      {standalone && <WorkingPracticePicker />}
      {(currentHospital as any)?.closedAt && <div className="module-alert" role="status">{t('clinicDesk.close.closedBanner')}</div>}

      {/* Tab Navigation */}
      <div className="si-7b57eef9">
        {tabs.map(tb => (
          <button key={tb} onClick={() => setTab(tb)}
            className={`hw-tab-btn ${tab === tb ? 'is-active' : ''}`}>
            {tb === 'queue' ? `📋 ${t('hospitalWorkflow.queueAndTriage')}` : tb === 'money' ? `🧾 ${t('clinicVisits.tab')}` : tb === 'stock' ? `💊 ${t('clinicStock.tab')}` : tb === 'register' ? `🔐 ${t('clinicPapers.registerTab')}` : tb === 'workflow' ? `🔄 ${t('hospitalWorkflow.clinicalWorkflow')}` : `🔀 ${t('hospitalWorkflow.referrals')}`}
          </button>
        ))}
      </div>

      {/* ═══ QUEUE TAB ═══ */}
      {tab === 'queue' && (
        <div>
          {standalone && <DeskAppointments key={hospitalId} hospitalId={hospitalId} onCheckedIn={loadQueue} />}
          <QueueStatsTiles queueStats={queueStats} queueStatusFilter={queueStatusFilter} setQueueStatusFilter={setQueueStatusFilter} t={t} />

          <div className="si-101fd1d0">
            <div className="si-0b20392f">
              <h2 className="si-670df8d2">{t('hospitalWorkflow.patientQueue')}</h2>
              {queueStatusFilter && (
                <span className="si-9d452bc4">
                  Filtered: <strong>{queueStatusFilter.replace(/_/g, ' ')}</strong>
                  <button onClick={() => setQueueStatusFilter('')} className="si-dff28099">✕</button>
                </span>
              )}
            </div>
            <button onClick={() => setShowCheckIn(true)} className="si-880bdf60">
              + {t('hospitalWorkflow.checkInPatient')}
            </button>
          </div>

          {queueNote && <div className="module-alert success" role="status">{queueNote}</div>}
          <FarmOutboxBanner items={queueWaiting} waiting={queueWaiting.filter(i => !i.error).length} onSendNow={() => { void queueOutbox.flush() }} onDiscard={queueOutbox.discard} onRetry={queueOutbox.retry} />
          <QueueList
            waitingIds={new Set(queueWaiting.filter(i => !i.error).map(i => String((i.payload as { queueId?: string }).queueId)))}
            queue={queue}
            queueStatusFilter={queueStatusFilter}
            t={t}
            speciesLabel={speciesLabel}
            formatDateTime={formatDateTime}
            onTriage={q => { setTriageTarget(q); setTriageForm({ triageLevel: 3, triageNotes: '' }) }}
            onStatusChange={handleQueueStatus}
            clinical={currentHospital?.clinical !== false}
            canTriage={currentHospital?.clinical !== false || !!currentHospital?.nurse}
            onReceipt={standalone ? q => {
              setReceiptFor({ id: q.animal_id, name: q.animal_name, species: q.animal_species, breed: q.animal_breed, owner_first_name: q.owner_first_name, owner_last_name: q.owner_last_name, queueEntryId: q.id, bookingId: q.booking_id || undefined })
              setTab('money')
            } : undefined}
            onOwnerDetails={standalone ? q => setOwnerFor(q) : undefined}
            onFamilyNumbers={standalone ? q => setNumbersFor(q) : undefined}
            onConsent={standalone ? q => setConsentFor({ id: q.animal_id, name: q.animal_name, ownerName: [q.owner_first_name, q.owner_last_name].filter(Boolean).join(' ') }) : undefined}
          />

          {showCheckIn && (
            <CheckInModal
              isNetwork={!!networkId}
              checkInMode={checkInMode}
              setCheckInMode={setCheckInMode}
              checkInAnimal={checkInAnimal}
              setCheckInAnimal={setCheckInAnimal}
              checkInError={checkInError}
              setCheckInError={setCheckInError}
              checkInForm={checkInForm}
              setCheckInForm={setCheckInForm}
              checkInSubmitting={checkInSubmitting}
              handleCheckIn={handleCheckIn}
              closeCheckInModal={closeCheckInModal}
              openRegisterMode={openRegisterMode}
              hospitalId={hospitalId}
              t={t}
              walkInForm={walkInForm}
              setWalkInForm={setWalkInForm}
              walkInPhotoPreview={walkInPhotoPreview}
              setWalkInPhotoFile={setWalkInPhotoFile}
              setWalkInPhotoPreview={setWalkInPhotoPreview}
              walkInError={walkInError}
              setWalkInError={setWalkInError}
              walkInRegistering={walkInRegistering}
              walkInFormValid={walkInFormValid}
              handleWalkInRegister={handleWalkInRegister}
              speciesCategories={speciesCategories}
              breedsForSpecies={breedsForSpecies}
              breedLabel={breedLabel}
              classTermsForSpecies={classTermsForSpecies}
              findClassTerm={findClassTerm}
              earTagSpecies={earTagSpecies}
              speciesLabel={speciesLabel}
              resolveLabel={resolveLabel}
            />
          )}

          <TriageModal
            triageTarget={triageTarget}
            setTriageTarget={setTriageTarget}
            triageForm={triageForm}
            setTriageForm={setTriageForm}
            handleTriage={handleTriage}
            t={t}
          />
        </div>
      )}

      {tab === 'money' && clinicTabs && (
        <ClinicMoneyTab key={hospitalId} hospitalId={hospitalId} registered={!!currentHospital?.gstRegistered} clinical={currentHospital?.clinical !== false} historyOnly={history}
          subject={receiptFor} onSubjectDone={() => setReceiptFor(null)} />
      )}

      {tab === 'stock' && mayOpen('stock') && <StockTab key={hospitalId} hospitalId={hospitalId} historyOnly={history} onOpenPlan={() => { window.location.href = '/vet-hospitals/manage?tab=plan' }} />}
      {tab === 'register' && mayOpen('register') && <DrugRegisterTab key={hospitalId} hospitalId={hospitalId} historyOnly={history} />}
      <EditFieldsSheet open={!!ownerFor} title={t('hospitalWorkflow.addOwner')} onClose={() => setOwnerFor(null)} onDone={() => { setOwnerFor(null); loadQueue() }}
        onSave={async v => { await apiService.nameEmergencyOwner(hospitalId, ownerFor.owner_id, { name: v.name, phone: v.phone || undefined, email: v.email || undefined }) }}
        fields={[{ key: 'name', label: t('hospitalWorkflow.walkIn.ownerName'), type: 'text', required: true },
          { key: 'phone', label: t('hospitalWorkflow.walkIn.ownerPhone'), type: 'text' }, { key: 'email', label: t('hospitalWorkflow.walkIn.ownerEmail'), type: 'text' }]}
        initial={{ name: '', phone: '', email: '' }} />
      {numbersFor && <DeskFamilyNumbersSheet hospitalId={hospitalId} ownerId={numbersFor.owner_id} ownerName={`${numbersFor.owner_first_name || ''} ${numbersFor.owner_last_name || ''}`.trim()} onClose={() => setNumbersFor(null)} />}
      {consentFor && <ConsentSheet hospitalId={hospitalId} clinicName={currentHospital?.name || ''} animal={consentFor} onClose={() => setConsentFor(null)} />}

      {/* ═══ WORKFLOW TAB ═══ */}
      {tab === 'workflow' && (
        <div>
          <WorkflowStatsGrid dashboard={dashboard} t={t} />

          <StagePipelineFilter stageFilter={stageFilter} setStageFilter={setStageFilter} t={t} />

          <div className="si-4c5f81c0">
            <div>
              <h2 className="si-670df8d2">{t('hospitalWorkflow.clinicalCases')}</h2>
              <p className="si-f03d86de">
                📋 Tracks detailed clinical journey for each patient (triage → examination → treatment → observation → discharge).
                Cases are <strong>auto-created</strong> when you click <em>Start Exam</em> in Queue &amp; Triage.
              </p>
            </div>
            <button onClick={() => setShowNewCase(true)} className="si-41d90713">+ {t('hospitalWorkflow.newCase')}</button>
          </div>

          <CasesList cases={cases} t={t} speciesLabel={speciesLabel} onSelectCase={loadCaseDetail} />

          <CaseDetailModal
            selectedCase={selectedCase}
            setSelectedCase={setSelectedCase}
            caseMedicalSummary={caseMedicalSummary}
            t={t}
            formatDateTime={formatDateTime}
            onAdvanceStage={s => { setTransTarget(selectedCase); setTransStage(s) }}
            onEdit={() => setEditingCase(selectedCase)}
          />

          <TransitionModal
            transTarget={transTarget}
            setTransTarget={setTransTarget}
            transStage={transStage}
            transNotes={transNotes}
            setTransNotes={setTransNotes}
            handleTransition={handleTransition}
            t={t}
          />

          <NewCaseModal
            showNewCase={showNewCase}
            setShowNewCase={setShowNewCase}
            caseAnimal={caseAnimal}
            setCaseAnimal={setCaseAnimal}
            caseForm={caseForm}
            setCaseForm={setCaseForm}
            handleCreateCase={handleCreateCase}
            hospitalId={hospitalId}
            t={t}
          />
        </div>
      )}

      {/* ═══ REFERRALS TAB ═══ */}
      {tab === 'referrals' && (
        <div>
          <div className="si-101fd1d0">
            <h2 className="si-670df8d2">{t('hospitalWorkflow.specialistReferrals')}</h2>
            <button onClick={() => setShowNewReferral(true)} className="si-880bdf60">+ {t('hospitalWorkflow.newReferral')}</button>
          </div>

          <ReferralsList referrals={referrals} t={t} speciesLabel={speciesLabel} onReferralAction={handleReferralAction} />

          <NewReferralModal
            showNewReferral={showNewReferral}
            setShowNewReferral={setShowNewReferral}
            selectedToVet={selectedToVet}
            setSelectedToVet={setSelectedToVet}
            referralAnimal={referralAnimal}
            setReferralAnimal={setReferralAnimal}
            referralForm={referralForm}
            setReferralForm={setReferralForm}
            referralError={referralError}
            setReferralError={setReferralError}
            referralSubmitting={referralSubmitting}
            handleCreateReferral={handleCreateReferral}
            hospitalId={hospitalId}
            t={t}
          />
        </div>
      )}

      <EditFieldsSheet
        open={!!editingCase}
        title={t('recordActions.hospitalCase.editTitle', { name: editingCase?.animal_name || t('hospitalWorkflow.unknown') })}
        fields={[
          { key: 'priority', label: t('hospitalWorkflow.priority'), type: 'select', options: PRIORITIES.map(p => ({ value: p, label: p })) },
          { key: 'diagnosis', label: t('hospitalWorkflow.diagnosis'), type: 'textarea' },
          { key: 'treatmentPlan', label: t('hospitalWorkflow.treatmentPlan'), type: 'textarea' },
          { key: 'dischargeSummary', label: t('recordActions.hospitalCase.dischargeSummary'), type: 'textarea' },
        ] as SheetField[]}
        initial={{
          priority: fieldText(editingCase?.priority) || 'normal', diagnosis: fieldText(editingCase?.diagnosis),
          treatmentPlan: fieldText(editingCase?.treatment_plan), dischargeSummary: fieldText(editingCase?.discharge_summary),
        }}
        onSave={values => apiService.updateWorkflowCase(editingCase.id, {
          priority: values.priority, diagnosis: textOrEmpty(values.diagnosis),
          treatmentPlan: textOrEmpty(values.treatmentPlan), dischargeSummary: textOrEmpty(values.dischargeSummary),
        })}
        onClose={() => setEditingCase(null)}
        onDone={() => { if (editingCase?.id) loadCaseDetail(editingCase.id); loadWorkflow() }}
      />
    </div>
  )
}
