import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../context/SettingsContext'
import { useMasterData } from '../context/MasterDataContext'
import { vetHospitalApi } from '../services/api/vetHospitalApi'
import apiService from '../services/api'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { InpatientStatsPanel } from '../components/inpatient/InpatientStatsPanel'
import { InpatientStatusFilters } from '../components/inpatient/InpatientStatusFilters'
import { InpatientCard } from '../components/inpatient/InpatientCard'
import { AdmitPatientModal, type AdmitForm } from '../components/inpatient/AdmitPatientModal'
import { RecordVitalsModal, type VitalsForm } from '../components/inpatient/RecordVitalsModal'
import { VitalsHistoryModal } from '../components/inpatient/VitalsHistoryModal'
import { MedicalHistoryModal } from '../components/inpatient/MedicalHistoryModal'

import { userMessage } from '../utils/userMessage'
import { EditFieldsSheet, textOrEmpty, textOrNull, numOrUndefined, type SheetField } from '../components/mobile/RowActions'
import { dateInput, fieldText } from '../utils/recordForm'
export default function InpatientManagement() {
  const { t } = useTranslation()
  const { formatDateTime, formatCurrency } = useSettings()
  const { speciesLabel } = useMasterData()

  const [hospitalId, setHospitalId] = useState('')
  const [hospitals, setHospitals] = useState<any[]>([])
  const [patients, setPatients] = useState<any[]>([])
  const [dashboard, setDashboard] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [showAdmit, setShowAdmit] = useState(false)
  const [showVitals, setShowVitals] = useState<any>(null)
  const [vitalsError, setVitalsError] = useState('')
  const [vitalsSubmitting, setVitalsSubmitting] = useState(false)
  const [showVitalsHistory, setShowVitalsHistory] = useState<any>(null)
  const [statusFilter, setStatusFilter] = useState('')
  const [admitAnimal, setAdmitAnimal] = useState<any>(null)
  const [viewHistory, setViewHistory] = useState<any>(null)
  const [medicalHistory, setMedicalHistory] = useState<any>(null)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [editingStay, setEditingStay] = useState<any>(null)
  const stayFields: SheetField[] = [
    { key: 'roomNumber', label: t('inpatientManagement.room'), type: 'text' },
    { key: 'bedNumber', label: t('inpatientManagement.bed'), type: 'text' },
    { key: 'careInstructions', label: t('inpatientManagement.care'), type: 'textarea' },
    { key: 'specialNeeds', label: t('recordActions.inpatient.specialNeeds'), type: 'textarea' },
    { key: 'estimatedDischarge', label: t('inpatientManagement.estDischarge'), type: 'date' },
    { key: 'dailyRate', label: t('inpatientManagement.dailyRate'), type: 'number' },
  ]

  const [admitForm, setAdmitForm] = useState<AdmitForm>({
    admissionType: 'overnight_observation', roomNumber: '', bedNumber: '',
    careInstructions: '', specialNeeds: '', estimatedDischarge: '', dailyRate: 0,
  })
  const [admitError, setAdmitError] = useState('')
  const [admitSubmitting, setAdmitSubmitting] = useState(false)
  const [vitalsForm, setVitalsForm] = useState<VitalsForm>({ temperature: '', heartRate: '', weight: '', notes: '' })

  useEffect(() => {
    (async () => {
      try {
        const list = await vetHospitalApi.listMyHospitals()
        setHospitals(list || [])
        if (list.length > 0) setHospitalId(list[0].id)
      } catch (err) { setLoadError(userMessage(err, 'common.failedToLoad')) }
    })()
  }, [])

  const loadData = useCallback(async () => {
    if (!hospitalId) return
    setLoading(true)
    try {
      const [p, d] = await Promise.all([
        apiService.listInpatients(hospitalId, statusFilter || undefined),
        apiService.getInpatientDashboard(hospitalId),
      ])
      setPatients(p.data || [])
      setDashboard(d.data || null)
      setLoadError('')
    } catch (err) { setLoadError(userMessage(err)) }
    setLoading(false)
  }, [hospitalId, statusFilter])

  useEffect(() => { loadData() }, [loadData])
  useAutoRefresh('inpatients', loadData)

  function closeAdmitModal() {
    setShowAdmit(false)
    setAdmitAnimal(null)
    setAdmitError('')
  }

  async function handleAdmit() {
    if (!hospitalId || !admitAnimal) return
    setAdmitError('')
    setAdmitSubmitting(true)
    try {
      await apiService.admitPatient(hospitalId, {
        ...admitForm,
        animalId: admitAnimal.id,
        ownerId: admitAnimal.owner_id,
      })
      setShowAdmit(false)
      setAdmitAnimal(null)
      setAdmitError('')
      setAdmitForm({ admissionType: 'overnight_observation', roomNumber: '', bedNumber: '', careInstructions: '', specialNeeds: '', estimatedDischarge: '', dailyRate: 0 })
      loadData()
    } catch (err: any) {
      setAdmitError(userMessage(err))
    }
    setAdmitSubmitting(false)
  }

  async function handleStatusChange(id: string, status: string) {
    try {
      setLoadError('')
      await apiService.updateInpatientStatus(id, status)
      loadData()
    } catch (err) { setLoadError(userMessage(err, 'common.failedToSave')) }
  }

  function closeVitalsModal() {
    setShowVitals(null)
    setVitalsError('')
  }

  async function handleVitalsSubmit() {
    if (!showVitals) return
    setVitalsError('')
    // Validate: no negative values
    const temp = vitalsForm.temperature ? parseFloat(vitalsForm.temperature) : null
    const hr = vitalsForm.heartRate ? parseInt(vitalsForm.heartRate) : null
    const wt = vitalsForm.weight ? parseFloat(vitalsForm.weight) : null
    if ((temp !== null && temp <= 0) || (hr !== null && hr <= 0) || (wt !== null && wt <= 0)) {
      setVitalsError(t('inpatientManagement.vitalsErrorNegative'))
      return
    }
    setVitalsSubmitting(true)
    try {
      const data: Record<string, unknown> = { notes: vitalsForm.notes }
      if (temp !== null) data.temperature = temp
      if (hr !== null) data.heartRate = hr
      if (wt !== null) data.weight = wt
      await apiService.addVitalsLog(showVitals.id, data)
      setShowVitals(null)
      setVitalsForm({ temperature: '', heartRate: '', weight: '', notes: '' })
      loadData()
    } catch (err: any) {
      setVitalsError(userMessage(err))
    }
    setVitalsSubmitting(false)
  }

  async function loadMedicalHistory(patient: any) {
    if (!patient.animal_id) return
    setViewHistory(patient)
    setLoadingHistory(true)
    setMedicalHistory(null)
    setHistoryError('')
    try {
      const res = await apiService.getAnimalMedicalSummary(patient.animal_id)
      setMedicalHistory(res.data || null)
    } catch (err) { setHistoryError(userMessage(err, 'common.failedToLoad')) }
    setLoadingHistory(false)
  }

  return (
    <div className="module-page si-5cec5e87">
      {loadError && <div className="card" role="alert">{loadError}</div>}
      <div className="si-a307e2db">
        <div>
          <h1 className="si-1bc3a9fe">🛏️ {t('inpatientManagement.title')}</h1>
          <p className="si-d078dad1">{t('inpatientManagement.subtitle')}</p>
        </div>
        <div className="si-d223efb3">
          {hospitals.length > 1 && (
            <select value={hospitalId} onChange={e => setHospitalId(e.target.value)} className="si-89cf1ca1">
              {hospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          )}
          <button onClick={() => setShowAdmit(true)} className="si-880bdf60">+ {t('inpatientManagement.admitPatient')}</button>
        </div>
      </div>

      {dashboard && (
        <InpatientStatsPanel dashboard={dashboard} statusFilter={statusFilter} onFilterChange={setStatusFilter} t={t} />
      )}

      <InpatientStatusFilters statusFilter={statusFilter} onChange={setStatusFilter} t={t} />

      {/* Patient Cards */}
      {loading ? (
        <div className="si-9fa8d292"><div className="spinner" /></div>
      ) : (
        <div className="si-ce7dfd54">
          {patients.length === 0 && <p className="si-2128b2c3">{t('inpatientManagement.noInpatients')}</p>}
          {patients.map(p => (
            <InpatientCard
              key={p.id}
              p={p}
              t={t}
              formatDateTime={formatDateTime}
              formatCurrency={formatCurrency}
              speciesLabel={speciesLabel}
              onShowVitals={setShowVitals}
              onShowVitalsHistory={setShowVitalsHistory}
              onLoadMedicalHistory={loadMedicalHistory}
              onStatusChange={handleStatusChange}
              onEdit={setEditingStay}
            />
          ))}
        </div>
      )}

      <EditFieldsSheet
        open={!!editingStay}
        title={t('recordActions.inpatient.editTitle', { name: editingStay?.animal_name || '' })}
        fields={stayFields}
        initial={{
          roomNumber: fieldText(editingStay?.room_number), bedNumber: fieldText(editingStay?.bed_number),
          careInstructions: fieldText(editingStay?.care_instructions), specialNeeds: fieldText(editingStay?.special_needs),
          estimatedDischarge: dateInput(editingStay?.estimated_discharge), dailyRate: fieldText(editingStay?.daily_rate),
        }}
        onSave={values => apiService.updateInpatientDetails(editingStay.id, {
          roomNumber: textOrEmpty(values.roomNumber), bedNumber: textOrEmpty(values.bedNumber),
          careInstructions: textOrEmpty(values.careInstructions), specialNeeds: textOrEmpty(values.specialNeeds),
          estimatedDischarge: textOrNull(values.estimatedDischarge), dailyRate: numOrUndefined(values.dailyRate),
        })}
        onClose={() => setEditingStay(null)}
        onDone={() => loadData()}
      />

      {showAdmit && (
        <AdmitPatientModal
          admitAnimal={admitAnimal}
          admitForm={admitForm}
          admitError={admitError}
          admitSubmitting={admitSubmitting}
          hospitalId={hospitalId}
          t={t}
          onSelectAnimal={a => { setAdmitAnimal(a); setAdmitError('') }}
          onFormChange={setAdmitForm}
          onSubmit={handleAdmit}
          onClose={closeAdmitModal}
        />
      )}

      {showVitals && (
        <RecordVitalsModal
          animalName={showVitals.animal_name}
          vitalsForm={vitalsForm}
          vitalsError={vitalsError}
          vitalsSubmitting={vitalsSubmitting}
          t={t}
          onFormChange={setVitalsForm}
          onSubmit={handleVitalsSubmit}
          onClose={closeVitalsModal}
        />
      )}

      {showVitalsHistory && (
        <VitalsHistoryModal
          patient={showVitalsHistory}
          t={t}
          formatDateTime={formatDateTime}
          onClose={() => setShowVitalsHistory(null)}
        />
      )}

      {viewHistory && (
        <MedicalHistoryModal
          patient={viewHistory}
          medicalHistory={medicalHistory}
          loadingHistory={loadingHistory}
          historyError={historyError}
          t={t}
          formatDateTime={formatDateTime}
          speciesLabel={speciesLabel}
          onClose={() => { setViewHistory(null); setMedicalHistory(null) }}
        />
      )}
    </div>
  )
}
