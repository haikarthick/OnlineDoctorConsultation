import React from 'react'
import { useTranslation } from 'react-i18next'
import { TimeSlot } from '../../types'
import { filterFutureSlots } from './bookConsultationShared'
import { useFormErrors, FormField, required, type FormSchema } from '../../forms'

interface Step2ChooseTimeProps {
  selectedDate: string
  onDateChange: (date: string) => void
  dateSearching: boolean
  autoSelectedDate: boolean
  bookingType: string
  onBookingTypeChange: (type: string) => void
  isFarmerOrEnterprise: boolean
  slotsLoading: boolean
  /** U8: the times could not be asked for - not the same as "no free times". */
  slotsError?: boolean
  onRetrySlots?: () => void
  /** The doctor is not available on the chosen day (the reason is theirs alone). */
  dayOff?: boolean
  availableSlots: TimeSlot[]
  selectedSlot: TimeSlot | null
  onSelectSlot: (slot: TimeSlot) => void
  onBack: () => void
  onContinue: () => void
  formatSlotTime: (time: string) => string
}

const Step2ChooseTime: React.FC<Step2ChooseTimeProps> = ({
  selectedDate, onDateChange, dateSearching, autoSelectedDate, bookingType, onBookingTypeChange,
  isFarmerOrEnterprise, slotsLoading, slotsError, onRetrySlots, dayOff, availableSlots, selectedSlot, onSelectSlot, onBack, onContinue, formatSlotTime
}) => {
  const { t } = useTranslation()
  const slotLabel = t('bookConsultation.availableSlots')
  const dateLabel = t('bookConsultation.selectDate')
  const schema: FormSchema = { date: { label: dateLabel, rules: [required(dateLabel)] }, slot: { label: slotLabel, rules: [required(slotLabel)] } }
  const form = useFormErrors(schema, { date: selectedDate, slot: selectedSlot?.startTime ?? '' })
  return (
    <div>
      <h2 className="si-7e63ec4f">{t('bookConsultation.chooseDateTime')}</h2>
      <div className="card si-478be2e9">
        <div className="card-body">
          <div className="form-row">
            <FormField form={form} name="date" label={dateLabel} required>
              {dp => (
              <>
              {dateSearching ? (
                <div className="si-7a759a78">
                  <div className="loading-spinner si-34eb3f90" />
                  <span className="si-c3e04596">{t('bookConsultation.findingNextDate')}</span>
                </div>
              ) : (
                <>
                  <input
                    {...dp}
                    type="date"
                    className="form-input"
                    value={selectedDate}
                    min={(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })()}
                    onChange={(e) => onDateChange(e.target.value)}
                  />
                  {autoSelectedDate && selectedDate && (
                    <p className="si-b21ad2cf">
                      ✓ {t('bookConsultation.nextAvailableAutoSelected')}
                    </p>
                  )}
                </>
              )}
              </>
              )}
            </FormField>
            <div className="form-group">
              <label className="form-label">{t('bookConsultation.consultationType')}</label>
              <select
                className="form-select"
                value={bookingType}
                onChange={(e) => onBookingTypeChange(e.target.value)}
              >
                <option value="video_call">📹 {t('bookConsultation.videoCall')}</option>
                <option value="phone">📞 {t('bookConsultation.phoneCall')}</option>
                <option value="in_person">🏥 {t('bookConsultation.inPerson')}</option>
                <option value="chat">💬 {t('bookConsultation.chatType')}</option>
                {isFarmerOrEnterprise && (
                  <option value="farm_visit">🚜 {t('bookConsultation.farmVisit')}</option>
                )}
              </select>
            </div>
          </div>
        </div>
      </div>

      {selectedDate && (
        <div className="card">
          <div className="card-header">
            <h3>{t('bookConsultation.availableSlots')}</h3>
          </div>
          <div className="card-body">
            <FormField form={form} name="slot" labelClassName="ff-sr" label={slotLabel} required>
            {({ id, 'aria-invalid': ai, 'aria-describedby': ad }) => (
            <div id={id} tabIndex={-1} aria-invalid={ai} aria-describedby={ad}>
            {slotsLoading ? (
              <div className="loading-container si-944918f6">
                <div className="loading-spinner" />
              </div>
            ) : slotsError ? (
              <div className="alert alert-error" role="alert">
                {t('bookConsultation.slotsLoadFailed')}{' '}
                {onRetrySlots && <button type="button" className="btn btn-secondary btn-sm" onClick={onRetrySlots}>{t('common.retry')}</button>}
              </div>
            ) : (() => {
              const futureSlots = filterFutureSlots(availableSlots, selectedDate)
              return futureSlots.length === 0 ? (
                <div className="empty-state si-95d82b41">
                  <p>{dayOff
                    ? t('manageSchedule.doctorDayOff')
                    : availableSlots.length === 0
                    ? t('bookConsultation.noSlotsAvailable')
                    : t('bookConsultation.allSlotsPassed')}</p>
                </div>
              ) : (
                <div className="time-slots-grid">
                  {futureSlots.map((slot, idx) => (
                    <div
                      key={idx}
                      className={`time-slot ${selectedSlot?.startTime === slot.startTime ? 'selected' : ''}`}
                      onClick={() => onSelectSlot(slot)}
                    >
                      {formatSlotTime(slot.startTime)} - {formatSlotTime(slot.endTime)}
                    </div>
                  ))}
                </div>
              )
            })()}
            </div>
            )}
            </FormField>
          </div>
        </div>
      )}

      <div className="si-2595c296">
        <button className="btn btn-outline" onClick={onBack}>{t('bookConsultation.back')}</button>
        <button
          className="btn btn-primary btn-lg"
          onClick={() => { if (form.validate()) onContinue() }}
        >
          {t('bookConsultation.ui.continue')}
        </button>
      </div>
    </div>
  )
}

export default Step2ChooseTime
