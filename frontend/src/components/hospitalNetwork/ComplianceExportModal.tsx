import React from 'react'
import { useFormErrors, FormField, required, notBefore, type FormSchema } from '../../forms'

export interface ComplianceExportModalProps {
  complianceFrom: string
  setComplianceFrom: (v: string) => void
  complianceTo: string
  setComplianceTo: (v: string) => void
  complianceGenerating: boolean
  complianceError: string
  onClose: () => void
  onExport: () => void
  t: (key: string) => string
}

const ComplianceExportModal: React.FC<ComplianceExportModalProps> = ({
  complianceFrom, setComplianceFrom, complianceTo, setComplianceTo,
  complianceGenerating, complianceError, onClose, onExport, t,
}) => {
  const fromLabel = t('complianceExport.exportFrom')
  const toLabel = t('complianceExport.exportTo')
  const schema: FormSchema = {
    from: { label: fromLabel, rules: [required(fromLabel)] },
    to: { label: toLabel, rules: [required(toLabel), notBefore('from')] },
  }
  const form = useFormErrors(schema, { from: complianceFrom, to: complianceTo })
  return (
    <div className="hn-modal-overlay" onClick={onClose}>
      <div className="hn-modal si-197ba518" onClick={e => e.stopPropagation()}>
        <div className="hn-modal-header">
          <h2>📋 {t('complianceExport.exportDateRange')}</h2>
          <button type="button" className="hn-modal-close" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        <div className="hn-modal-body">
          {complianceError && <div className="module-alert error">{complianceError}</div>}
          <div className="module-form-row">
            <FormField form={form} name="from" groupClass="module-form-group" labelClassName="module-label" label={fromLabel} required>
              {p => <input {...p} type="date" className="module-input" value={complianceFrom} onChange={e => setComplianceFrom(e.target.value)} />}
            </FormField>
            <FormField form={form} name="to" groupClass="module-form-group" labelClassName="module-label" label={toLabel} required>
              {p => <input {...p} type="date" className="module-input" value={complianceTo} onChange={e => setComplianceTo(e.target.value)} />}
            </FormField>
          </div>
        </div>
        <div className="hn-modal-actions">
          <button type="button" className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button
            type="button"
            className="module-btn primary"
            disabled={complianceGenerating}
            onClick={() => { if (form.validate()) onExport() }}
          >
            {complianceGenerating ? `⏳ ${t('complianceExport.generating')}` : `⬇️ ${t('complianceExport.downloadReport')}`}
          </button>
        </div>
      </div>
    </div>
  )
}

export default ComplianceExportModal
