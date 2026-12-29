import ClinicVisitNotice from '../components/animals/ClinicVisitNotice'
import { useViewOnly } from '../hooks/useViewOnly'
import MergeSuggestions from '../components/animals/MergeSuggestions'
import { tagDigits } from '../utils/animalTag'
import { escapeHtml as esc } from '../utils/escapeHtml'
import { matchesAnimalId } from '../utils/animalId'
import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useSpeciesCategories, useFarmProfile } from '../hooks/useFarmProfile'
import { useSaveAction } from '../hooks/useSaveAction'
import { useSettings } from '../context/SettingsContext'
import apiService from '../services/api'
import './ModulePage.css'
import { useTranslation } from 'react-i18next'
import { useScrollToForm } from '../hooks/useScrollToForm'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useMasterData } from '../context/MasterDataContext'
import AnimalFilterBar from '../components/animals/AnimalFilterBar'
import AnimalFormModal from '../components/animals/AnimalFormModal'
import AnimalCard from '../components/animals/AnimalCard'
import AnimalDetailModal from '../components/animals/AnimalDetailModal'
import BulkImportModal from '../components/animals/BulkImportModal'
import { FindByCardSheet } from '../components/animals/FindByCardSheet'
import { ReceiveAnimalSheet } from '../components/animals/AnimalHandover'
import { emptyAnimalFormData, animalToFormData, buildAnimalPayload, type AnimalData, type EnterpriseOption, type GroupOption } from '../components/animals/animalsShared'

import { userMessage } from '../utils/userMessage'
import { parseCsvRows } from '../utils/parseCsv'
import type { ImportProblem } from '../components/animals/BulkImportModal'
import { appLocale } from '../utils/appLocale'
const Animals: React.FC = () => {
  const { t, i18n } = useTranslation()
  const lock = useViewOnly()
  const { breedsForSpecies, breedLabel, classTermsForSpecies, findClassTerm, speciesIcon, earTagSpecies, speciesLabel, resolveLabel } = useMasterData()
  const speciesCategories = useSpeciesCategories()

  const { user } = useAuth()
  const { formatDate } = useSettings()
  const navigate = useNavigate()
  const [animals, setAnimals] = useState<AnimalData[]>([])
  const [listError, setListError] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const formRef = useScrollToForm(showForm)
  const [editingAnimal, setEditingAnimal] = useState<AnimalData | null>(null)
  const [detailAnimal, setDetailAnimal] = useState<AnimalData | null>(null)
  const [formData, setFormData] = useState(emptyAnimalFormData)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [findByCardOpen, setFindByCardOpen] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const [speciesFilter, setSpeciesFilter] = useState('')
  const [enterpriseFilter, setEnterpriseFilter] = useState('')
  const [groupFilter, setGroupFilter] = useState('')
  const [vetView, setVetView] = useState<'my-pets' | 'patients'>('my-pets')

  // Bulk import state (farmer only)
  const [showBulkImport, setShowBulkImport] = useState(false)
  const [importPreview, setImportPreview] = useState<any[]>([])
  const [importResults, setImportResults] = useState<{ created: number; failed: number; errors: string[]; problems?: ImportProblem[] } | null>(null)
  // The farm the imported animals are added to ('' = the person's own animals, on no farm).
  const [importEnterpriseId, setImportEnterpriseId] = useState('')
  const [importLoading, setImportLoading] = useState(false)
  const [passportLoading, setPassportLoading] = useState<string | null>(null)
  const [importError, setImportError] = useState('')
  const csvInputRef = React.useRef<HTMLInputElement>(null)

  // Enterprise / group options for farmer role
  const [enterpriseOptions, setEnterpriseOptions] = useState<EnterpriseOption[]>([])
  const [groupOptions, setGroupOptions] = useState<GroupOption[]>([])

  const isVet = user?.role === 'veterinarian'
  const isAdmin = user?.role === 'admin'
  const isFarmer = user?.role === 'farmer'
  const isPetOwner = user?.role === 'pet_owner'
  const canManageAnimals = isPetOwner || isFarmer || (isVet && vetView === 'my-pets')

  const breeds = useMemo(() => breedsForSpecies(formData.species), [formData.species, breedsForSpecies])
  // What the form shows (and therefore what it may send) follows the species and class chosen.
  const { profile: formProfile } = useFarmProfile({ speciesCode: formData.species, animalClass: formData.animalClass, gender: formData.gender })
  const placementVisible = (isFarmer || isAdmin) && enterpriseOptions.length > 0
  const saveAnimal = useSaveAction(
    async (payload: Record<string, unknown>, editingId: string | null) => {
      if (editingId) await apiService.updateAnimal(editingId, payload)
      else await apiService.createAnimal(payload)
    },
    t('animals.toasts.failedSave'),
  )
  const showEarTag = earTagSpecies.includes(formData.species)

  // Load enterprises for farmer
  useEffect(() => {
    if (!isFarmer && !isAdmin) return
    apiService.listEnterprises({ limit: 100 }).then(res => {
      setEnterpriseOptions((res.data?.items || []).map((e: any) => ({ id: e.id, name: e.name })))
    }).catch(() => setError(t('animals.toasts.failedLoadEnterprises')))
  }, [isFarmer, isAdmin, t])

  // Load groups when enterprise changes in form
  useEffect(() => {
    if (!formData.enterpriseId) { setGroupOptions([]); return }
    apiService.listAnimalGroups(formData.enterpriseId, { limit: 100 }).then(res => {
      setGroupOptions((res.data?.items || []).map((g: any) => ({ id: g.id, name: g.name })))
    }).catch(() => setGroupOptions([]))
  }, [formData.enterpriseId])

  const fetchAnimals = async () => {
    try {
      setLoading(true)
      setListError('')
      const params: { view?: string } = {}
      if (isVet && vetView === 'patients') params.view = 'patients'
      // U3: the server answers 20 by default; a farmer or a clinic has more. Read page by page (200 each) up to 2,000.
      let animalList: AnimalData[] = []
      for (let offset = 0; offset < 2000; offset += 200) {
        const res = await apiService.listAnimals({ ...params, limit: 200, offset })
        const page: AnimalData[] = res.data?.animals || []
        animalList = [...animalList, ...page]
        const total = Number(res.data?.total) || 0
        if (page.length < 200 || animalList.length >= total) break
      }

      // For farmers, also load enterprise animals (not personally owned but part of their enterprise)
      if (isFarmer && enterpriseOptions.length > 0) {
        const enterpriseAnimalPromises = enterpriseOptions.map(ent =>
          apiService.listEnterpriseAnimals(ent.id, { limit: 200 }).catch(() => ({ data: { items: [] } }))
        )
        const enterpriseResults = await Promise.all(enterpriseAnimalPromises)
        const enterpriseAnimals = enterpriseResults.flatMap((r: any) => r.data?.items || [])
        const existingIds = new Set(animalList.map((a: AnimalData) => a.id))
        const newEntAnimals = enterpriseAnimals.filter((a: any) => !existingIds.has(a.id))
        animalList = [...animalList, ...newEntAnimals]
      }

      setAnimals(animalList)

    } catch (err) {
      // U4: a failed load is not "you have no animals".
      setAnimals([])
      setListError(userMessage(err, 'animals.loadFailed'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchAnimals() }, [vetView])
  useAutoRefresh('animals', fetchAnimals)

  const handleCSVFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const text = ev.target?.result as string
      const parsed = parseCsvRows(text)
      if (parsed.headers.length === 0 || parsed.rows.length === 0) { setImportError(t('animals.importNeedsRows')); return }
      const rows = parsed.rows.filter(r => r.name)
      if (rows.length === 0) { setImportError(t('animals.importNeedsNames')); return }
      setImportPreview(rows)
      setImportError('')
      setImportResults(null)
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const downloadTemplate = () => {
    // animalClass is optional - species-correct terms like cattle_cow, cattle_bull,
    // sheep_ewe, etc. (see ANIMAL_CLASS_TERMS in constants/speciesBreeds.ts); leave
    // blank for species without class terms, or to just use gender.
    // Production columns (milk, births, status) are accepted only for an animal that can have them:
    // a bull row with a milk yield is rejected with a message naming the row and the field.
    const csv = 'name,species,breed,gender,animalClass,dateOfBirth,weight,color,microchipId,earTagId,breedingStatus,parity,lastBirthDate,avgDailyMilkLitres\n' +
      'Bessie,Cattle,Gir,female,cattle_cow,2020-01-15,450,Black & White,900118001234567,,pregnant,2,2026-03-01,9.5\n' +
      'Raja,Horse,Marwari,male,,2019-06-01,520,Brown,,,,,,\n'
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'animal_import_template.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  const handleBulkImport = async () => {
    if (importPreview.length === 0) return
    setImportLoading(true)
    setImportError('')
    try {
      const result: any = await apiService.bulkImportAnimals(importPreview, importEnterpriseId || undefined)
      setImportResults(result?.data)
      setImportPreview([])
      await fetchAnimals()
    } catch (err: any) {
      setImportError(userMessage(err))
    } finally {
      setImportLoading(false)
    }
  }

  const resetForm = () => {
    setFormData(emptyAnimalFormData)
    setEditingAnimal(null)
    saveAnimal.reset()
  }

  const openEditForm = (a: AnimalData) => {
    saveAnimal.reset()
    setFormData(animalToFormData(a, breedsForSpecies(a.species)))
    setEditingAnimal(a)
    setShowForm(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // Only the fields this species and class shows are sent, and a cleared field clears on edit.
    const payload = buildAnimalPayload(formData, formProfile, { editing: !!editingAnimal, placementVisible })
    const wasEditing = !!editingAnimal
    // On failure the form stays open and filled (nothing typed is lost); the footer shows the
    // server's own message, or "waiting for connection", with Retry.
    const saved = await saveAnimal.run(payload, editingAnimal?.id ?? null)
    if (!saved) return
    setSuccessMsg(wasEditing ? t('animals.toasts.updated') : t('animals.toasts.registered'))
    setShowForm(false)
    resetForm()
    fetchAnimals()
    setTimeout(() => setSuccessMsg(''), 3000)
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm(t('animals.toasts.confirmRemove'))) return
    try {
      await apiService.deleteAnimal(id)
      setSuccessMsg(t('animals.toasts.removed'))
      fetchAnimals()
      setTimeout(() => setSuccessMsg(''), 3000)
    } catch (err: any) {
      setError(userMessage(err, 'animals.toasts.failedRemove'))
    }
  }

  // Filter animals
  const filteredAnimals = animals.filter(a => {
    const matchSearch = !searchTerm || a.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      matchesAnimalId(a.uniqueId, searchTerm) ||
      (a.earTagId || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (tagDigits(searchTerm).length >= 4 && tagDigits(`${a.earTagId || ''} ${a.microchipId || ''}`).includes(tagDigits(searchTerm))) ||
      (a.microchipId || '').toLowerCase().includes(searchTerm.toLowerCase())
    const matchSpecies = !speciesFilter || a.species === speciesFilter
        const matchEnterprise = !enterpriseFilter || a.enterpriseId === enterpriseFilter
    const matchGroup = !groupFilter || a.groupId === groupFilter
    return matchSearch && matchSpecies && matchEnterprise && matchGroup
  })

  const uniqueSpecies = [...new Set(animals.map(a => a.species))]

  const handleDownloadPassport= async (animal: AnimalData) => {
    // Open the window SYNCHRONOUSLY before any await - browsers block popups
    // opened after an async gap because they're no longer tied to the user gesture.
    const win = window.open('', '_blank')
    if (!win) {
      setError(t('animals.toasts.popupBlocked'))
      return
    }
    // Show a loading placeholder immediately so the window isn't blank
    win.document.write(`<html><body style="font-family:Arial;padding:40px;text-align:center"><p>⏳ ${t('animals.toasts.passportGenerating')}</p></body></html>`)

    setPassportLoading(animal.id)
    try {
      // `/medical-records/animal/:id` was never a registered route - it 404'd on
      // every passport and the .catch() below turned that into "No medical
      // records found" on a printed medical document. The real endpoint is the
      // list route with an animalId filter, which returns { data: { records } }.
      let vaccFailed = false
      let medFailed = false
      const [vaccRes, medRes] = await Promise.all([
        apiService.get(`/vaccinations/animal/${animal.id}`).catch(() => { vaccFailed = true; return null }),
        apiService.get(`/medical-records?animalId=${animal.id}&limit=100`).catch(() => { medFailed = true; return null })
      ])
      const vaccinations: any[] = (vaccRes?.data?.data?.records || vaccRes?.data?.records || vaccRes?.data?.data?.vaccinations || (Array.isArray(vaccRes?.data?.data) ? vaccRes.data.data : []) || [])
        .filter((v: any) => !(v?.enteredByMistakeAt || v?.entered_by_mistake_at))
      const records: any[] = medRes?.data?.data?.records || medRes?.data?.records || (Array.isArray(medRes?.data?.data) ? medRes.data.data : []) || []

      // U20: the printed passport is in the person's language, species and sex as words, not codes.
      const P = (k: string, o?: Record<string, unknown>) => esc(String(t(`animals.passportPrint.${k}`, o as any)))
      const na = P('notRecorded')
      const sexWord = animal.gender ? (i18n.exists(`animals.form.${animal.gender}`) ? String(t(`animals.form.${animal.gender}`)) : animal.gender) : ''
      const microchipHtml = animal.microchipId
        ? '<div class="info-item"><span class="label">' + P('microchip') + ':</span> ' + esc(animal.microchipId) + '</div>'
        : ''
      const vaccRowsHtml = vaccinations.map((v: any) =>
        '<tr><td>' + esc(v.vaccineName || v.vaccine_name || '') + '</td>' +
        '<td>' + (esc((v.dateAdministered || v.date_administered || '').split('T')[0]) || na) + '</td>' +
        '<td>' + (esc((v.nextDueDate || v.next_due_date || '').split('T')[0]) || na) + '</td>' +
        '<td>' + (esc(v.batchNumber || v.batch_number || '') || na) + '</td></tr>'
      ).join('')
      // A failed fetch must never render as "none found" on a medical document -
      // an empty section has to mean "there are none", not "we could not ask".
      const couldNotLoad = (what: string) =>
        '<p style="color:#b91c1c;font-weight:600">⚠ ' + P('couldNotLoad', { what }) + '</p>'
      const vaccHtml = vaccFailed
        ? couldNotLoad(String(t('animals.passportPrint.vaccSection')))
        : vaccinations.length === 0
        ? '<p style="color:#999">' + P('noVacc') + '</p>'
        : '<table><thead><tr><th>' + P('vaccine') + '</th><th>' + P('dateGiven') + '</th><th>' + P('nextDue') + '</th><th>' + P('batch') + '</th></tr></thead><tbody>' + vaccRowsHtml + '</tbody></table>'
      const medRowsHtml = records.map((r: any) =>
        '<tr><td>' + (esc((r.createdAt || r.created_at || '').split('T')[0]) || na) + '</td>' +
        '<td>' + esc(r.recordType || r.record_type || r.type || '') + '</td>' +
        '<td>' + esc(r.title || '') + '</td>' +
        '<td>' + (esc(r.vetName || r.vet_name || '') || na) + '</td></tr>'
      ).join('')
      const medHtml = medFailed
        ? couldNotLoad(String(t('animals.passportPrint.medSection')))
        : records.length === 0
        ? '<p style="color:#999">' + P('noMed') + '</p>'
        : '<table><thead><tr><th>' + P('date') + '</th><th>' + P('type') + '</th><th>' + P('recordTitle') + '</th><th>' + P('vet') + '</th></tr></thead><tbody>' + medRowsHtml + '</tbody></table>'

      const html = `<!DOCTYPE html>
<html lang="${esc(i18n.language)}">
<head>
  <title>${P('title')} - ${esc(animal.name)}</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 800px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a5276; border-bottom: 2px solid #1a5276; padding-bottom: 10px; }
    h2 { color: #2e4057; margin-top: 24px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th { background: #1a5276; color: white; padding: 8px 12px; text-align: left; }
    td { padding: 8px 12px; border-bottom: 1px solid #eee; }
    tr:nth-child(even) { background: #f8f9fa; }
    .info-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin: 12px 0; }
    .info-item { display: flex; gap: 8px; } .label { font-weight: bold; color: #555; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <h1>&#x1F43E; ${P('heading')}</h1>
  <p style="color:#666; margin:0;">${P('generatedOn', { date: new Date().toLocaleDateString(appLocale()) })}</p>
  <h2>${P('animalInfo')}</h2>
  <div class="info-grid">
    <div class="info-item"><span class="label">${P('name')}:</span> ${esc(animal.name)}</div>
    <div class="info-item"><span class="label">${P('species')}:</span> ${esc(animal.species ? speciesLabel(animal.species, t) : '') || na}</div>
    <div class="info-item"><span class="label">${P('breed')}:</span> ${esc(animal.breed || '') || na}</div>
    <div class="info-item"><span class="label">${P('sex')}:</span> ${esc(sexWord) || na}</div>
    <div class="info-item"><span class="label">${P('dob')}:</span> ${animal.dateOfBirth ? esc(animal.dateOfBirth.split('T')[0]) : na}</div>
    <div class="info-item"><span class="label">${P('weight')}:</span> ${animal.weight ? esc(String(animal.weight) + ' kg') : na}</div>
    ${microchipHtml}
  </div>
  <h2>${P('vaccHeading', { count: vaccinations.length })}</h2>
  ${vaccHtml}
  <h2>${P('medHeading', { count: records.length })}</h2>
  ${medHtml}
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`

      win.document.open()
      win.document.write(html)
      win.document.close()
    } catch (err) {
      console.error('Failed to generate health passport', err)
      win.document.write(`<html><body style="font-family:Arial;padding:40px"><p style="color:red">${esc(String(t('animals.passportPrint.failed')))}</p></body></html>`)
      win.document.close()
    } finally {
      setPassportLoading(null)
    }
  }

  return (
    <div className="module-page">
      <ClinicVisitNotice />
      <div className="module-header">
        <div>
          <h1>{isFarmer ? '🐄' : '🐾'} {isVet ? (vetView === 'my-pets' ? t('animals.pageTitles.petOwner') : t('animals.pageTitles.vet')) : isAdmin ? t('animals.pageTitles.admin') : isFarmer ? t('animals.pageTitles.farmer') : t('animals.pageTitles.petOwner')}</h1>
          <p className="si-48d05eba">
            {isVet ? (vetView === 'my-pets' ? t('animals.subtitles.vetMyPets') : t('animals.subtitles.vet')) : isAdmin ? t('animals.subtitles.admin') : isFarmer ? t('animals.subtitles.farmer') : t('animals.subtitles.petOwner')}
          </p>
        </div>
        <div className="si-d223efb3">
          {isFarmer && (
            <>
              <button className="btn-small si-0a803082" onClick={downloadTemplate}>
                ⬇️ {t('animals.downloadTemplate')}
              </button>
              <button className="btn-small si-0a803082" onClick={() => { setShowBulkImport(true); setImportPreview([]); setImportResults(null); setImportError(''); setImportEnterpriseId(enterpriseFilter) }} {...lock}>
                📥 {t('animals.importCSV')}
              </button>
            </>
          )}
          {(isPetOwner || isFarmer || (isVet && vetView === 'my-pets')) && (
            <button className="btn-small si-0a803082" onClick={() => setReceiveOpen(true)} {...lock}>
              🤝 {t('animals.handover.receiveOpen')}
            </button>
          )}
          {canManageAnimals && (
            <button className="btn-primary" onClick={() => { resetForm(); setShowForm(!showForm) }} {...lock}>
              {showForm ? t('animals.actions.cancel') : t('animals.registerAnimal')}
            </button>
          )}
        </div>
      </div>

      {successMsg && <div className="si-3e658aef">{successMsg}</div>}
      {error && <div className="si-1bc255da">{error}</div>}
      {(isPetOwner || isFarmer) && <MergeSuggestions onMerged={fetchAnimals} />}
      <ReceiveAnimalSheet open={receiveOpen} onClose={() => setReceiveOpen(false)}
        onReceived={name => { setSuccessMsg(t('animals.handover.received', { name })); void fetchAnimals() }} />

      {/* ─── Vet View Tabs ─────────────────────────────── */}
      {isVet && (
        <div className="module-tabs si-478be2e9">
          <button className={`module-tab ${vetView === 'my-pets' ? 'active' : ''}`} onClick={() => setVetView('my-pets')}>
            🐾 {t('animals.vetTabs.myPets')}
          </button>
          <button className={`module-tab ${vetView === 'patients' ? 'active' : ''}`} onClick={() => setVetView('patients')}>
            🩺 {t('animals.vetTabs.patientAnimals')}
          </button>
          <button className="module-tab" onClick={() => setFindByCardOpen(true)}>
            🔎 {t('animalLookup.open_button')}
          </button>
        </div>
      )}
      {isVet && <FindByCardSheet open={findByCardOpen} onClose={() => setFindByCardOpen(false)} onOpen={a => { setVetView('patients'); setDetailAnimal(a) }} />}

      {/* ─── Search & Filter Bar ───────────────────────────── */}
      {!showForm && animals.length > 0 && (
        <AnimalFilterBar
          animalNames={animals.map(a => a.name)}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          speciesFilter={speciesFilter}
          setSpeciesFilter={setSpeciesFilter}
          uniqueSpecies={uniqueSpecies}
          isFarmer={isFarmer}
          enterpriseOptions={enterpriseOptions}
          enterpriseFilter={enterpriseFilter}
          setEnterpriseFilter={setEnterpriseFilter}
          groupOptions={groupOptions}
          groupFilter={groupFilter}
          setGroupFilter={setGroupFilter}
          filteredCount={filteredAnimals.length}
          t={t}
          speciesIcon={speciesIcon}
          speciesLabel={speciesLabel}
        />
      )}

      {/* ─── Registration / Edit Form Modal ──────────────── */}
      {showForm && (
        <AnimalFormModal
          formRef={formRef}
          formData={formData}
          setFormData={setFormData}
          editingAnimal={editingAnimal}
          onClose={() => { setShowForm(false); resetForm() }}
          onSubmit={handleSubmit}
          isSubmitting={saveAnimal.status === 'saving'}
          saveStatus={saveAnimal.status}
          saveError={saveAnimal.error}
          saveOffline={saveAnimal.offline}
          onRetry={() => handleSubmit({ preventDefault: () => undefined } as React.FormEvent)}
          breeds={breeds}
          showEarTag={showEarTag}
          speciesCategories={speciesCategories}
          classTermsForSpecies={classTermsForSpecies}
          findClassTerm={findClassTerm}
          breedLabel={breedLabel}
          resolveLabel={resolveLabel}
          isFarmer={isFarmer}
          isAdmin={isAdmin}
          enterpriseOptions={enterpriseOptions}
          groupOptions={groupOptions}
          animals={animals}
          navigate={navigate}
          t={t}
        />
      )}

      {/* ─── Animal Cards ──────────────────────────────────── */}
      <div className="module-content">
        {loading ? (
          <div className="si-86638a30">
            <div className="loading-spinner" />
            <p className="si-c429ecf4">{t('animals.loading')}</p>
          </div>
        ) : listError ? (
          <div className="alert alert-error" role="alert">
            {listError}{' '}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { void fetchAnimals() }}>{t('common.retry')}</button>
          </div>
        ) : filteredAnimals.length === 0 ? (
          <div className="si-9fa8d292">
            <div className="si-86e06f73">🐾</div>
            <h3 className="si-e34d1325">{searchTerm || speciesFilter ? t('animals.emptySearch') : t('animals.emptyAnimals')}</h3>
            <p className="si-50edd4e9">{canManageAnimals ? t('animals.petOwnerCTA') : t('animals.adminCTA')}</p>
            {canManageAnimals && !showForm && (
              <button className="btn-primary si-b0aee75b" onClick={() => { resetForm(); setShowForm(true) }} {...lock}>{t('animals.registerAnimal')}</button>
            )}
          </div>
        ) : (
          <div className="animal-card-grid">
            {filteredAnimals.map(animal => (
              <AnimalCard
                key={animal.id}
                animal={animal}
                t={t}
                speciesIcon={speciesIcon}
                speciesLabel={speciesLabel}
                breedLabel={breedLabel}
                findClassTerm={findClassTerm}
                resolveLabel={resolveLabel}
                formatDate={formatDate}
                isVet={isVet}
                isAdmin={isAdmin}
                isPetOwner={isPetOwner}
                canManageAnimals={canManageAnimals}
                copiedId={copiedId}
                setCopiedId={setCopiedId}
                setError={setError}
                navigate={navigate}
                onViewDetails={setDetailAnimal}
                onEdit={openEditForm}
                onDelete={handleDelete}
                onDownloadPassport={handleDownloadPassport}
                passportLoading={passportLoading}
              />
            ))}
          </div>
        )}
      </div>

      {/* ─── Detail Modal ──────────────────────────────────── */}
      {detailAnimal && (
        <AnimalDetailModal
          detailAnimal={detailAnimal}
          onClose={() => setDetailAnimal(null)}
          onEdit={(a) => { setDetailAnimal(null); openEditForm(a) }}
          onChanged={() => { setDetailAnimal(null); fetchAnimals() }}
          canManageAnimals={canManageAnimals}
          t={t}
          speciesIcon={speciesIcon}
          speciesLabel={speciesLabel}
          breedLabel={breedLabel}
          findClassTerm={findClassTerm}
          resolveLabel={resolveLabel}
          formatDate={formatDate}
          navigate={navigate}
        />
      )}
      {/* ── Bulk Import Modal ────────────────────────────── */}
      {showBulkImport && (
        <BulkImportModal
          onClose={() => setShowBulkImport(false)}
          t={t}
          csvInputRef={csvInputRef}
          handleCSVFile={handleCSVFile}
          downloadTemplate={downloadTemplate}
          importError={importError}
          importPreview={importPreview}
          setImportPreview={setImportPreview}
          importResults={importResults}
          importLoading={importLoading}
          handleBulkImport={handleBulkImport}
          enterpriseOptions={enterpriseOptions}
          importEnterpriseId={importEnterpriseId}
          setImportEnterpriseId={setImportEnterpriseId}
          speciesLabel={speciesLabel}
        />
      )}
    </div>
  )
}

export default Animals
