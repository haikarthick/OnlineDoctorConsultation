export const formatDuration = (s: number) => {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
    : `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
}

/** VPR-130: the structured part of a consultation's notes, as the form holds it (numbers as typed text). */
export interface ClinicalForm {
  subjective: string
  objective: string
  plan: string
  temperatureC: string
  heartRate: string
  respiratoryRate: string
  mucousMembranes: string
  weightKg: string
  bodyConditionScore: string
}

export const MUCOUS_MEMBRANES = ['pink', 'pale', 'congested', 'cyanotic', 'icteric'] as const

export const emptyClinical = (): ClinicalForm => ({
  subjective: '', objective: '', plan: '', temperatureC: '', heartRate: '', respiratoryRate: '', mucousMembranes: '', weightKg: '', bodyConditionScore: '',
})

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v))

/** The form from a consultation as the server sends it (GET /consultations/:id). */
export function clinicalFromConsultation(c: any): ClinicalForm {
  const n = c?.clinicalNotes || {}
  const v = n.vitals || {}
  return {
    subjective: txt(n.subjective), objective: txt(n.objective), plan: txt(n.plan),
    temperatureC: txt(v.temperatureC), heartRate: txt(v.heartRate), respiratoryRate: txt(v.respiratoryRate), mucousMembranes: txt(v.mucousMembranes),
    weightKg: txt(c?.consultWeightKg ?? n.weightKg), bodyConditionScore: txt(c?.consultBodyCondition ?? n.bodyConditionScore),
  }
}

const num = (v: string) => (v.trim() === '' ? null : Number(v))

/** What the server takes (PUT /consultations/:id clinicalNotes). */
export function clinicalPayload(f: ClinicalForm) {
  return {
    subjective: f.subjective || null, objective: f.objective || null, plan: f.plan || null,
    vitals: { temperatureC: num(f.temperatureC), heartRate: num(f.heartRate), respiratoryRate: num(f.respiratoryRate), mucousMembranes: f.mucousMembranes || null },
    weightKg: num(f.weightKg), bodyConditionScore: num(f.bodyConditionScore),
  }
}

export const hasClinical = (f: ClinicalForm) => Object.values(f).some(v => v.trim() !== '')
