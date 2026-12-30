import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import apiService from '../../services/api'
import { useSettings } from '../../context/SettingsContext'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, required, notBefore, type FormSchema } from '../../forms'
import { userMessage } from '../../utils/userMessage'
import { businessToday } from '../../utils/businessDate'

interface Doctor { userId: string; firstName?: string; lastName?: string; clinicName?: string }
interface DayOff { id: string; overrideDate: string; overrideType: 'unavailable' | 'custom_hours'; reason?: string }

const EMPTY = { from: '', to: '', reason: '' }
const dayOf = (raw: string) => String(raw).split('T')[0]

/** The dates from `from` to `to`, both included. */
function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  const end = new Date(to + 'T12:00:00Z')
  for (const d = new Date(from + 'T12:00:00Z'); d <= end && out.length <= 90; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().split('T')[0])
  }
  return out
}

/**
 * Admin: any one doctor's holidays - add, change or remove. A holiday is that doctor's day off, the same record the
 * doctor keeps on their own schedule screen. The platform itself has no holidays.
 */
export default function HolidayManagement() {
  const { t } = useTranslation()
  const { formatDate } = useSettings()
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [doctorId, setDoctorId] = useState('')
  const [daysOff, setDaysOff] = useState<DayOff[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ ...EMPTY })
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null)

  useEffect(() => {
    apiService.listVets({ limit: 100, includeUnchecked: 'true' })
      .then((res: any) => setDoctors(res?.data?.vets || res?.vets || (Array.isArray(res?.data) ? res.data : [])))
      .catch((err: unknown) => setMessage({ text: userMessage(err, 'holidayManagement.loadFailed'), isError: true }))
  }, [])

  const load = useCallback(async () => {
    if (!doctorId) { setDaysOff([]); return }
    setLoading(true)
    try {
      const today = businessToday()
      const res: any = await apiService.listDateOverrides(doctorId, today)
      setDaysOff((res?.data || []).filter((d: DayOff) => d.overrideType === 'unavailable'))
    } catch (err) {
      setDaysOff([])
      setMessage({ text: userMessage(err, 'holidayManagement.loadFailed'), isError: true })
    } finally { setLoading(false) }
  }, [doctorId])

  useEffect(() => { void load() }, [load])

  const schema: FormSchema = {
    from: { id: 'holiday-from', label: t('holidayManagement.from'), rules: [required(t('holidayManagement.from'))] },
    to: { id: 'holiday-to', label: t('holidayManagement.to'), rules: [notBefore('from')] },
  }
  const checks = useFormErrors(schema, form)

  const reset = () => { setForm({ ...EMPTY }); setEditing(false) }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setMessage(null)
    if (!checks.validate()) return
    const dates = datesBetween(form.from, form.to || form.from)
    if (dates.length === 0 || dates.length > 90) { setMessage({ text: t('holidayManagement.rangeInvalid'), isError: true }); return }
    setSaving(true)
    try {
      await apiService.bulkCreateDateOverrides({ veterinarianId: doctorId, dates, overrideType: 'unavailable', reason: form.reason || undefined })
      setMessage({ text: t('holidayManagement.saved'), isError: false })
      reset(); await load()
    } catch (err) {
      setMessage({ text: userMessage(err, 'holidayManagement.saveFailed'), isError: true })
    } finally { setSaving(false) }
  }

  const remove = async (id: string) => {
    if (!window.confirm(t('holidayManagement.removeConfirm'))) return
    setMessage(null)
    try {
      await apiService.deleteDateOverride(id)
      setMessage({ text: t('holidayManagement.removed'), isError: false })
      await load()
    } catch (err) {
      setMessage({ text: userMessage(err, 'holidayManagement.saveFailed'), isError: true })
    }
  }

  const edit = (d: DayOff) => {
    setForm({ from: dayOf(d.overrideDate), to: dayOf(d.overrideDate), reason: d.reason || '' })
    setEditing(true)
  }

  const doctorName = (d: Doctor) => [[d.firstName, d.lastName].filter(Boolean).join(' '), d.clinicName].filter(Boolean).join(' - ')

  return (
    <div className="module-page">
      <div className="page-header">
        <div>
          <h1>🎉 {t('holidayManagement.title')}</h1>
          <p className="page-subtitle">{t('holidayManagement.subtitle')}</p>
        </div>
      </div>

      {message && <div className={`modal-alert ${message.isError ? 'error' : 'success'} si-7e63ec4f`} role={message.isError ? 'alert' : 'status'}>{message.text}</div>}

      <div className="module-form-group">
        <label className="module-label" htmlFor="holiday-doctor">{t('holidayManagement.chooseDoctor')}</label>
        <select id="holiday-doctor" className="module-input" value={doctorId}
          onChange={e => { setDoctorId(e.target.value); reset(); setMessage(null) }}>
          <option value="">{t('holidayManagement.doctorPlaceholder')}</option>
          {doctors.map(d => <option key={d.userId} value={d.userId}>{doctorName(d)}</option>)}
        </select>
      </div>

      {doctorId && (
        <>
          <form className="card" onSubmit={save} noValidate>
            <div className="card-body">
              <RequiredLegend />
              <div className="module-form-row">
                <FormField form={checks} name="from" groupClass="module-form-group" labelClassName="module-label" label={t('holidayManagement.from')} required>
                  {p => <input {...p} className="module-input" type="date" value={form.from} disabled={editing}
                    onChange={e => setForm({ ...form, from: e.target.value })} />}
                </FormField>
                <FormField form={checks} name="to" groupClass="module-form-group" labelClassName="module-label" label={t('holidayManagement.to')}>
                  {p => <input {...p} className="module-input" type="date" min={form.from || undefined} value={form.to} disabled={editing}
                    onChange={e => setForm({ ...form, to: e.target.value })} />}
                </FormField>
                <div className="module-form-group">
                  <label className="module-label" htmlFor="holiday-reason">{t('holidayManagement.reason')}</label>
                  <input id="holiday-reason" className="module-input" maxLength={200} value={form.reason}
                    onChange={e => setForm({ ...form, reason: e.target.value })} />
                </div>
              </div>
              <p>{t('holidayManagement.existingBookings')}</p>
              <FormErrorSummary form={checks} />
              <button type="submit" className="module-btn primary" disabled={saving}>
                {saving ? t('holidayManagement.saving') : t(editing ? 'holidayManagement.saveChange' : 'holidayManagement.addHoliday')}
              </button>
              {editing && <button type="button" className="module-btn" onClick={reset}>{t('holidayManagement.cancel')}</button>}
            </div>
          </form>

          {loading ? <p role="status">{t('holidayManagement.loading')}</p>
            : daysOff.length === 0 ? <p>{t('holidayManagement.none')}</p>
              : daysOff.map(d => (
                <div key={d.id} className="card">
                  <div className="card-body">
                    <p><strong>{formatDate(dayOf(d.overrideDate) + 'T12:00:00', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</strong>
                      {d.reason ? ` - ${d.reason}` : ''}</p>
                    <button type="button" className="module-btn small" onClick={() => edit(d)}>{t('holidayManagement.edit')}</button>
                    <button type="button" className="module-btn small danger" onClick={() => void remove(d.id)}>{t('holidayManagement.remove')}</button>
                  </div>
                </div>
              ))}
        </>
      )}
    </div>
  )
}
