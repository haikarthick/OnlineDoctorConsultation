import React, { useState, useEffect, useCallback } from 'react'
import { viewOnlyLock } from '../../hooks/useViewOnly'
import { useFormErrors, FormField, FormErrorSummary, RequiredLegend, requiredMsg, type FormSchema, type Rule } from '../../forms'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../../context/SettingsContext'
import apiService from '../../services/api'
import '../../styles/modules.css'
import './WriteReview.css'

import { userMessage } from '../../utils/userMessage'
interface ReviewableConsultation {
  consultationId: string
  bookingId: string
  vetId: string
  vetName: string
  vetSpecialization: string
  vetAvatarUrl?: string
  vetClinicName?: string
  consultationDate: string
  consultationReason?: string
  consultationType: string
}

/** A recorded clinic visit the family has not reviewed yet (VPR-125): the review belongs to the clinic. */
interface ReviewableVisit {
  visitId: string
  hospitalId: string
  clinicName: string
  city?: string
  visitDate: string
  animalName?: string
}

interface WriteReviewProps {
  consultationId?: string
  vetId?: string
  onNavigate: (path: string) => void
}

const QUICK_TAGS = [
  '👍 Professional',
  '❤️ Caring',
  '⚡ Punctual',
  '💬 Great Communication',
  '🧠 Knowledgeable',
  '💰 Good Value',
  '🏥 Clean Facility',
  '🔄 Would Return',
]

const RATING_LABELS: Record<number, string> = {
  1: 'ratingPoor',
  2: 'ratingFair',
  3: 'ratingGood',
  4: 'ratingVeryGood',
  5: 'ratingExcellent',
}

function getInitials(name: string) {
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
}

function formatConsultationType(type: string) {
  const map: Record<string, string> = {
    video_call: '📹 Video Call', video: '📹 Video',
    chat: '💬 Chat', phone: '📞 Phone',
    in_person: '🏥 In Person',
  }
  return map[type] || type
}

const WriteReview: React.FC<WriteReviewProps> = ({ consultationId, vetId, onNavigate }) => {
  const { t } = useTranslation()
  const { formatDate } = useSettings()

  // Determine initial step from URL params or props
  const urlParams = new URLSearchParams(window.location.search)
  const urlConsultationId = consultationId || urlParams.get('consultationId') || ''
  const urlVetId = vetId || urlParams.get('vetId') || ''
  const hasUrlParams = !!(urlConsultationId && urlVetId)

  const [step, setStep] = useState<'pick' | 'write'>(hasUrlParams ? 'write' : 'pick')
  const [reviewableConsultations, setReviewableConsultations] = useState<ReviewableConsultation[]>([])
  const [loadingConsultations, setLoadingConsultations] = useState(false)
  const [selectedConsultation, setSelectedConsultation] = useState<ReviewableConsultation | null>(null)
  const [visits, setVisits] = useState<ReviewableVisit[]>([])
  const [selectedVisit, setSelectedVisit] = useState<ReviewableVisit | null>(null)

  const [rating, setRating] = useState(0)
  const [hoverRating, setHoverRating] = useState(0)
  const [comment, setComment] = useState('')
  const [isPublic, setIsPublic] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')

  const loadConsultations = useCallback(async () => {
    try {
      setLoadingConsultations(true)
      const [result, visitResult] = await Promise.all([
        apiService.getReviewableConsultations(),
        apiService.getReviewableVisits().catch(() => ({ data: [] })),
      ])
      setReviewableConsultations(Array.isArray(result.data) ? result.data : [])
      setVisits(Array.isArray(visitResult.data) ? visitResult.data : [])
    } catch (err: any) {
      setError(userMessage(err, 'writeReview.failedToSubmit'))
    } finally {
      setLoadingConsultations(false)
    }
  }, [t])

  // Load reviewable consultations when on pick step
  useEffect(() => {
    if (step === 'pick') {
      loadConsultations()
    }
  }, [step, loadConsultations])

  // If URL params provided, create a minimal consultation object for display
  useEffect(() => {
    if (hasUrlParams && !selectedConsultation) {
      setSelectedConsultation({
        consultationId: urlConsultationId,
        bookingId: '',
        vetId: urlVetId,
        vetName: urlParams.get('vetName') || t('writeReview.ui.yourVet'),
        vetSpecialization: urlParams.get('spec') || t('writeReview.ui.general'),
        consultationDate: urlParams.get('date') || '',
        consultationType: urlParams.get('type') || 'video',
      })
    }
  }, [hasUrlParams]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectVisit = (v: ReviewableVisit) => {
    setSelectedVisit(v)
    setSelectedConsultation(null)
    setStep('write')
    setError('')
  }

  const handleSelectConsultation = (c: ReviewableConsultation) => {
    setSelectedVisit(null)
    setSelectedConsultation(c)
    setStep('write')
    setError('')
  }

  const ratingChosen: Rule = v => (v === '0' || v === '' ? { key: 'writeReview.errorSelectRating' } : null)
  const commentLong: Rule = v => (v.trim().length > 0 && v.trim().length < 10 ? { key: 'writeReview.errorMinChars' } : null)
  const schema: FormSchema = {
    rating: { label: t('writeReview.overallRating'), rules: [ratingChosen] },
    comment: { label: t('writeReview.yourReview'), rules: [requiredMsg('writeReview.errorWriteComment'), commentLong] },
  }
  const form = useFormErrors(schema, { rating: String(rating), comment })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!form.validate()) return
    if (!selectedConsultation && !selectedVisit) { setStep('pick'); return }

    try {
      setSubmitting(true)
      if (selectedVisit) {
        await apiService.createVisitReview({ visitId: selectedVisit.visitId, rating, comment: comment.trim(), isPublic })
        setSubmitted(true)
        return
      }
      if (!selectedConsultation) return
      await apiService.createReview({
        consultationId: selectedConsultation.consultationId,
        veterinarianId: selectedConsultation.vetId,
        rating,
        comment: comment.trim(),
        isPublic,
      })
      setSubmitted(true)
    } catch (err: any) {
      setError(userMessage(err, 'writeReview.failedToSubmit'))
    } finally {
      setSubmitting(false)
    }
  }

  /* ────── SUCCESS ────── */
  const reviewedName = selectedVisit ? selectedVisit.clinicName : selectedConsultation?.vetName || ''
  if (submitted && (selectedConsultation || selectedVisit)) {
    return (
      <div className="module-page">
        <div className="wr-success">
          <div className="wr-success-icon">🎉</div>
          <h1 className="si-dab75309">{t('writeReview.thankYou')}</h1>
          <p className="si-712f4327">
            {t('writeReview.submittedFor', { name: reviewedName })}
          </p>
          <p className="si-ccddda80">
            {t('writeReview.helpCommunity')}
          </p>
          <div className="si-6625a27e">
            <button className="module-btn primary" onClick={() => onNavigate('/my-bookings')}>
              {t('writeReview.myBookings')}
            </button>
            <button className="module-btn" onClick={() => onNavigate('/dashboard')}>
              {t('writeReview.dashboard')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  /* ────── STEP 1: PICK CONSULTATION ────── */
  if (step === 'pick') {
    return (
      <div className="module-page">
        <div className="module-header">
          <div>
            <h1>{t('writeReview.title')}</h1>
            <p className="module-subtitle">{t('writeReview.pickSubtitle')}</p>
          </div>
          <div className="module-header-actions">
            <button className="module-btn" onClick={() => onNavigate('/my-bookings')}>
              {t('writeReview.backToBookings')}
            </button>
          </div>
        </div>

        {error && <div className="module-alert error">{error}</div>}

        {loadingConsultations ? (
          <div className="loading-container"><div className="loading-spinner" /></div>
        ) : reviewableConsultations.length === 0 && visits.length === 0 ? (
          <div className="wr-empty">
            <div className="wr-empty-icon">🎉</div>
            <h3>{t('writeReview.noReviewable')}</h3>
            <p>{t('writeReview.noReviewableDesc')}</p>
            <button className="module-btn primary" onClick={() => onNavigate('/my-bookings')}>
              {t('writeReview.myBookings')}
            </button>
          </div>
        ) : (<>
          {visits.length > 0 && (<>
            <h2 className="wr-section-title">{t('publicPages.visitReview.visits')}</h2>
            <div className="wr-consultation-list">
              {visits.map(v => (
                <button type="button" key={v.visitId} className="wr-consultation-card wr-card-button" onClick={() => handleSelectVisit(v)}>
                  <div className="wr-avatar-initials" aria-hidden="true">🏥</div>
                  <div className="wr-vet-info">
                    <p className="wr-vet-name">{v.animalName ? t('publicPages.visitReview.visitOf', { animal: v.animalName, clinic: v.clinicName }) : t('publicPages.visitReview.visitAt', { clinic: v.clinicName })}</p>
                    {v.city && <p className="wr-vet-meta">{v.city}</p>}
                    <p className="wr-consult-date">📅 {formatDate(v.visitDate)}</p>
                  </div>
                  <div className="wr-arrow" aria-hidden="true">›</div>
                </button>
              ))}
            </div>
          </>)}
          {reviewableConsultations.length > 0 && visits.length > 0 && <h2 className="wr-section-title">{t('publicPages.visitReview.consultations')}</h2>}
          <div className="wr-consultation-list">
            {reviewableConsultations.map(c => (
              <div key={c.consultationId} className="wr-consultation-card" onClick={() => handleSelectConsultation(c)}>
                {c.vetAvatarUrl ? (
                  <img src={c.vetAvatarUrl} alt={c.vetName} className="wr-avatar" />
                ) : (
                  <div className="wr-avatar-initials">{getInitials(c.vetName)}</div>
                )}
                <div className="wr-vet-info">
                  <p className="wr-vet-name">{c.vetName}</p>
                  <p className="wr-vet-meta">
                    {c.vetSpecialization}
                    {c.vetClinicName ? ` • ${c.vetClinicName}` : ''}
                  </p>
                  <span className="wr-consult-badge">{formatConsultationType(c.consultationType)}</span>
                  {c.consultationDate && (
                    <p className="wr-consult-date">
                      📅 {formatDate(c.consultationDate)}
                    </p>
                  )}
                  {c.consultationReason && (
                    <p className="wr-consult-date si-38436050">
                      {c.consultationReason.slice(0, 80)}{c.consultationReason.length > 80 ? '…' : ''}
                    </p>
                  )}
                </div>
                <div className="wr-arrow">›</div>
              </div>
            ))}
          </div>
        </>)}
      </div>
    )
  }

  /* ────── STEP 2: WRITE REVIEW ────── */
  return (
    <div className="module-page">
      <div className="module-header">
        <div>
          <h1>{t('writeReview.title')}</h1>
          {(selectedConsultation || selectedVisit) && (
            <p className="module-subtitle">
              {t('writeReview.writeFor', { name: reviewedName })}
            </p>
          )}
        </div>
        <div className="module-header-actions">
          {!hasUrlParams && (
            <button className="module-btn" onClick={() => { setStep('pick'); setError('') }}>
              {t('writeReview.backToPick')}
            </button>
          )}
        </div>
      </div>

      <div className="module-card si-4b1d66f9">
        {error && <div className="wr-error">{error}</div>}

        {selectedVisit && (
          <div className="wr-context-banner">
            <div className="wr-context-initials" aria-hidden="true">🏥</div>
            <div className="wr-context-info">
              <div className="wr-context-label">{t('publicPages.visitReview.reviewingClinic')}</div>
              <p className="wr-context-name">{selectedVisit.clinicName}</p>
              <div className="wr-context-meta">📅 {formatDate(selectedVisit.visitDate)}{selectedVisit.animalName ? ` · ${selectedVisit.animalName}` : ''}</div>
            </div>
          </div>
        )}

        {/* Doctor context banner */}
        {selectedConsultation && (
          <div className="wr-context-banner">
            {selectedConsultation.vetAvatarUrl ? (
              <img src={selectedConsultation.vetAvatarUrl} alt={selectedConsultation.vetName} className="wr-context-avatar" />
            ) : (
              <div className="wr-context-initials">🩺</div>
            )}
            <div className="wr-context-info">
              <div className="wr-context-label">{t('writeReview.reviewingDoctor')}</div>
              <p className="wr-context-name">{selectedConsultation.vetName}</p>
              <div className="wr-context-meta">
                {selectedConsultation.vetSpecialization}
                {selectedConsultation.vetClinicName ? ` • ${selectedConsultation.vetClinicName}` : ''}
                {selectedConsultation.consultationDate && (
                  <span> · 📅 {formatDate(selectedConsultation.consultationDate)} · {formatConsultationType(selectedConsultation.consultationType)}</span>
                )}
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <RequiredLegend />
          {/* Star Rating */}
          <FormField form={form} name="rating" groupClass="module-form-group" labelClassName="module-label" label={t('writeReview.overallRating')} required>
            {p => (
            <div id={p.id} aria-invalid={p['aria-invalid']} aria-describedby={p['aria-describedby']} tabIndex={-1} className="wr-stars">
              {[1, 2, 3, 4, 5].map(star => (
                <span
                  key={star}
                  className={`wr-star${star <= (hoverRating || rating) ? ' active' : ''}`}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  onClick={() => setRating(star)}
                >★</span>
              ))}
            </div>
            )}
          </FormField>
          <p className="wr-rating-label">
            {(hoverRating || rating) > 0 ? t(`writeReview.${RATING_LABELS[hoverRating || rating]}`) : ''}
          </p>

          {/* Comment */}
          <FormField form={form} name="comment" groupClass="module-form-group" labelClassName="module-label" label={t('writeReview.yourReview')} required hint={t('writeReview.charCount', { count: comment.length })}>
            {p => (
            <textarea
              {...p}
              className="module-input si-3f7753b6"
              rows={5}
              placeholder={t('writeReview.reviewPlaceholder')}
              value={comment}
              onChange={e => setComment(e.target.value)}
            />
            )}
          </FormField>

          {/* Quick Tags */}
          <div className="module-form-group">
            <label className="module-label">{t('writeReview.quickTags')}</label>
            <div className="wr-tags">
              {QUICK_TAGS.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className={`wr-tag${comment.includes(tag) ? ' selected' : ''}`}
                  onClick={() => {
                    if (comment.includes(tag)) {
                      setComment(comment.replace(tag, '').replace(/\s{2,}/g, ' ').trim())
                    } else {
                      setComment(prev => prev ? `${prev} ${tag}` : tag)
                    }
                  }}
                >{tag}</button>
              ))}
            </div>
          </div>

          {/* Make Public */}
          <div className="module-form-group">
            <label className="si-a3a642f8">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={e => setIsPublic(e.target.checked)}
                className="si-a858f960"
              />
              <span>
                <strong>{t('writeReview.isPublic')}</strong>
                <br />
                <span className="si-c3b93ebb">{t('writeReview.isPublicDesc')}</span>
              </span>
            </label>
          </div>

          <FormErrorSummary form={form} />

          {/* Submit */}
          <div className="si-7c261ac2">
            <button
              type="button"
              className="module-btn"
              onClick={() => !hasUrlParams ? setStep('pick') : onNavigate('/my-bookings')}
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="module-btn primary"
              disabled={submitting}
             {...viewOnlyLock()}>
              {submitting ? t('writeReview.submitting') : t('writeReview.submitReview')}
            </button>
          </div>

        </form>
      </div>
    </div>
  )
}

export default WriteReview
