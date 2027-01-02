import React from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useTranslation } from 'react-i18next'
import { DateOverride } from './manageScheduleShared'

interface HolidaysTabProps {
  /** The doctor's own whole days off, today onwards. */
  daysOff: DateOverride[]
  formatDate: (d: string | Date, opts?: Intl.DateTimeFormatOptions) => string
  onAddNew: () => void
  onDelete: (id: string) => void
}

/**
 * A holiday belongs to one doctor (the platform never closes). These are the same records the calendar shows as days off,
 * added with the same form; no other doctor sees them.
 */
const HolidaysTab: React.FC<HolidaysTabProps> = ({ daysOff, formatDate, onAddNew, onDelete }) => {
  const { t } = useTranslation()

  return (
    <div>
      <div className="si-101fd1d0">
        <h2 className="si-670df8d2">{t('manageSchedule.myHolidays')}</h2>
        <button type="button" className="btn btn-primary" onClick={onAddNew}>+ {t('manageSchedule.addHoliday')}</button>
      </div>

      <div className="card si-20cc5dae">
        <p className="si-9f6f0e77">{t('manageSchedule.myHolidaysInfo')}</p>
      </div>

      {daysOff.length === 0 ? (
        <div className="card si-f6d75b01">
          <div className="si-75bae6a3">🎉</div>
          <p>{t('manageSchedule.noUpcomingHolidays')}</p>
        </div>
      ) : (
        <div className="si-b1691638">
          {daysOff.map(d => {
            const day = String(d.overrideDate).split('T')[0]
            return (
              <div key={d.id} className="card ms-holiday-card">
                <div>
                  <strong className="si-38c57a68">{d.reason || t('manageSchedule.dayOff')}</strong>
                  <span className="si-3d174d55">
                    {formatDate(day + 'T12:00:00', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>
                <button type="button" className="btn btn-sm btn-danger" aria-label={t('manageSchedule.removeHoliday')} onClick={() => onDelete(d.id)} {...viewOnlyLock()}>✕</button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default HolidaysTab
