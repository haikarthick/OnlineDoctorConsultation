import ReportableDiseaseNotice from '../ReportableDiseaseNotice'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { FormField, FormErrorSummary, useFormErrors, numberBetween, required, type FormSchema } from '../../forms'
import { type ClinicalForm, MUCOUS_MEMBRANES } from './consultationRoomShared'

interface NotesPanelProps {
  diagnosis: string
  onChangeDiagnosis: (v: string) => void
  notes: string
  onChangeNotes: (v: string) => void
  /** VPR-130: what the owner reported, the examination with vitals, and the plan. */
  clinical: ClinicalForm
  onChangeClinical: (v: ClinicalForm) => void
  savingNotes: boolean
  notesSaved: boolean
  onSave: () => void
}

interface NoteTemplate { id: string; name: string; subjective: string | null; objective: string | null; assessment: string | null; plan: string | null }

/**
 * The vet's consultation notes in four parts: S (what the owner reports), O (vitals and the examination),
 * A (the diagnosis, the same field the records and the reportable-disease check read) and P (the plan).
 * Weight and body condition are saved into the animal's one weight history. A vet keeps their own templates.
 */
const NotesPanel: React.FC<NotesPanelProps> = ({
  diagnosis, onChangeDiagnosis, notes, onChangeNotes, clinical, onChangeClinical, savingNotes, notesSaved, onSave
}) => {
  const { t } = useTranslation()
  const set = (k: keyof ClinicalForm) => (v: string) => onChangeClinical({ ...clinical, [k]: v })

  const schema: FormSchema = useMemo(() => ({
    temperatureC: { label: t('consultationRoom.soap.temperature'), rules: [numberBetween(t('consultationRoom.soap.temperature'), 25, 46)] },
    heartRate: { label: t('consultationRoom.soap.heartRate'), rules: [numberBetween(t('consultationRoom.soap.heartRate'), 5, 500)] },
    respiratoryRate: { label: t('consultationRoom.soap.respiratoryRate'), rules: [numberBetween(t('consultationRoom.soap.respiratoryRate'), 1, 250)] },
    weightKg: { label: t('consultationRoom.soap.weight'), rules: [numberBetween(t('consultationRoom.soap.weight'), 0.01, 20000)] },
    bodyConditionScore: { label: t('consultationRoom.soap.bodyCondition'), rules: [numberBetween(t('consultationRoom.soap.bodyCondition'), 1, 9)] },
  }), [t])
  const form = useFormErrors(schema, clinical as unknown as Record<string, unknown>)

  // The vet's own templates
  const [templates, setTemplates] = useState<NoteTemplate[]>([])
  const [templateName, setTemplateName] = useState('')
  const [naming, setNaming] = useState(false)
  const [templateMsg, setTemplateMsg] = useState('')
  const nameSchema: FormSchema = useMemo(() => ({
    templateName: { label: t('consultationRoom.soap.templateName'), rules: [required(t('consultationRoom.soap.templateName'))] },
  }), [t])
  const nameForm = useFormErrors(nameSchema, { templateName })
  useEffect(() => {
    let active = true
    apiService.listNoteTemplates().then((r: any) => { if (active) setTemplates(r?.data || []) }).catch(() => { /* the panel works without templates */ })
    return () => { active = false }
  }, [])

  const applyTemplate = (id: string) => {
    const tpl = templates.find(x => x.id === id)
    if (!tpl) return
    // Fills only what is still empty: nothing the vet already wrote is overwritten.
    onChangeClinical({
      ...clinical,
      subjective: clinical.subjective || tpl.subjective || '',
      objective: clinical.objective || tpl.objective || '',
      plan: clinical.plan || tpl.plan || '',
    })
    if (!diagnosis && tpl.assessment) onChangeDiagnosis(tpl.assessment)
    setTemplateMsg(t('consultationRoom.soap.templateApplied', { name: tpl.name }))
  }

  const saveTemplate = async () => {
    if (!nameForm.validate()) return
    try {
      const r: any = await apiService.saveNoteTemplate({
        name: templateName.trim(), subjective: clinical.subjective, objective: clinical.objective, assessment: diagnosis, plan: clinical.plan,
      })
      const saved: NoteTemplate = r?.data
      setTemplates(list => [...list.filter(x => x.id !== saved.id && x.name !== saved.name), saved].sort((a, b) => a.name.localeCompare(b.name)))
      setTemplateMsg(t('consultationRoom.soap.templateSaved', { name: saved.name }))
      setNaming(false); setTemplateName(''); nameForm.reset()
    } catch (err) {
      setTemplateMsg(userMessage(err, 'consultationRoom.soap.templateSaveFailed'))
    }
  }

  const removeTemplate = async (tpl: NoteTemplate) => {
    try {
      await apiService.deleteNoteTemplate(tpl.id)
      setTemplates(list => list.filter(x => x.id !== tpl.id))
      setTemplateMsg(t('consultationRoom.soap.templateDeleted', { name: tpl.name }))
    } catch (err) {
      setTemplateMsg(userMessage(err, 'consultationRoom.soap.templateDeleteFailed'))
    }
  }

  const save = () => { if (form.validate()) onSave() }

  const vital = (name: keyof ClinicalForm, label: string, step: string) => (
    <FormField form={form} name={name} label={label}>
      {p => <input {...p} className="form-input" type="number" inputMode="decimal" step={step} value={clinical[name]} onChange={e => set(name)(e.target.value)} />}
    </FormField>
  )

  return (
    <div className="si-daad42f2">
      <div className="soap-templates">
        {templates.length > 0 && (
          <div className="form-group">
            <label className="form-label" htmlFor="soap-template-pick">{t('consultationRoom.soap.useTemplate')}</label>
            <select id="soap-template-pick" className="form-input" value="" onChange={e => applyTemplate(e.target.value)}>
              <option value="">{t('consultationRoom.soap.chooseTemplate')}</option>
              {templates.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        {naming ? (
          <>
            <FormField form={nameForm} name="templateName" label={t('consultationRoom.soap.templateName')} required>
              {p => <input {...p} className="form-input" maxLength={80} value={templateName} onChange={e => setTemplateName(e.target.value)} />}
            </FormField>
            <button type="button" className="btn btn-secondary btn-sm" onClick={saveTemplate} {...viewOnlyLock()}>{t('consultationRoom.soap.saveTemplate')}</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setNaming(false); nameForm.reset() }}>{t('common.cancel')}</button>
          </>
        ) : (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setNaming(true); setTemplateMsg('') }}>{t('consultationRoom.soap.saveAsTemplate')}</button>
        )}
        {templates.length > 0 && !naming && (
          <details>
            <summary>{t('consultationRoom.soap.manageTemplates')}</summary>
            <ul>
              {templates.map(x => (
                <li key={x.id}>{x.name}{' '}
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => removeTemplate(x)} aria-label={t('consultationRoom.soap.deleteTemplateNamed', { name: x.name })} {...viewOnlyLock()}>{t('common.delete')}</button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {templateMsg && <p className="soap-template-msg" role="status">{templateMsg}</p>}
      </div>

      <FormErrorSummary form={form} />

      <section className="soap-section">
        <h5 className="soap-section-title">{t('consultationRoom.soap.subjective')}</h5>
        <textarea className="form-input" rows={3} aria-label={t('consultationRoom.soap.subjective')} placeholder={t('consultationRoom.soap.subjectiveHint')}
          value={clinical.subjective} onChange={e => set('subjective')(e.target.value)} />
      </section>

      <section className="soap-section">
        <h5 className="soap-section-title">{t('consultationRoom.soap.objective')}</h5>
        <div className="soap-vitals">
          {vital('temperatureC', t('consultationRoom.soap.temperature'), '0.1')}
          {vital('heartRate', t('consultationRoom.soap.heartRate'), '1')}
          {vital('respiratoryRate', t('consultationRoom.soap.respiratoryRate'), '1')}
          <div className="form-group">
            <label className="form-label" htmlFor="soap-mm">{t('consultationRoom.soap.mucousMembranes')}</label>
            <select id="soap-mm" className="form-input" value={clinical.mucousMembranes} onChange={e => set('mucousMembranes')(e.target.value)}>
              <option value="">{t('consultationRoom.soap.notChecked')}</option>
              {MUCOUS_MEMBRANES.map(m => <option key={m} value={m}>{t(`consultationRoom.soap.mm.${m}`)}</option>)}
            </select>
          </div>
          {vital('weightKg', t('consultationRoom.soap.weight'), '0.1')}
          {vital('bodyConditionScore', t('consultationRoom.soap.bodyCondition'), '0.5')}
        </div>
        <p className="recent-farm-records-hint">{t('consultationRoom.soap.weightHint')}</p>
        <textarea className="form-input" rows={3} aria-label={t('consultationRoom.soap.objective')} placeholder={t('consultationRoom.soap.objectiveHint')}
          value={clinical.objective} onChange={e => set('objective')(e.target.value)} />
      </section>

      <section className="soap-section">
        <h5 className="soap-section-title">{t('consultationRoom.soap.assessment')}</h5>
        <textarea className="form-input" rows={3} aria-label={t('consultationRoom.diagnosis')} placeholder={t('consultationRoom.enterDiagnosis')}
          value={diagnosis} onChange={e => onChangeDiagnosis(e.target.value)} />
        <ReportableDiseaseNotice text={diagnosis} />
      </section>

      <section className="soap-section">
        <h5 className="soap-section-title">{t('consultationRoom.soap.plan')}</h5>
        <textarea className="form-input" rows={3} aria-label={t('consultationRoom.soap.plan')} placeholder={t('consultationRoom.soap.planHint')}
          value={clinical.plan} onChange={e => set('plan')(e.target.value)} />
      </section>

      <div className="form-group si-6acd75e8">
        <label className="form-label" htmlFor="soap-other">{t('consultationRoom.soap.otherNotes')}</label>
        <textarea id="soap-other" className="form-input" rows={4}
          placeholder={t('consultationRoom.notesDocumentPlaceholder')}
          value={notes} onChange={e => onChangeNotes(e.target.value)} />
      </div>
      <button type="button" className="btn btn-primary" onClick={save} disabled={savingNotes} {...viewOnlyLock()}>
        {savingNotes ? `⏳ ${t('consultationRoom.saving')}` : notesSaved ? `✅ ${t('consultationRoom.saved')}` : `💾 ${t('consultationRoom.saveNotes')}`}
      </button>
    </div>
  )
}

export default NotesPanel
