import React from 'react'
import { useTranslation } from 'react-i18next'
import { EmailTemplate } from './EmailTemplatesCard'
import { useFormErrors, FormField, required, type FormSchema } from '../../forms'

interface Props {
  editingTemplate: string | null
  templateDraft: EmailTemplate
  setTemplateDraft: React.Dispatch<React.SetStateAction<EmailTemplate>>
  savingTemplate: boolean
  onClose: () => void
  onSave: () => void
}

const EmailTemplateEditModal: React.FC<Props> = ({ editingTemplate, templateDraft, setTemplateDraft, savingTemplate, onClose, onSave }) => {
  const { t } = useTranslation()
  const subjectLabel = t('emailTemplates.subject')
  const bodyLabel = t('emailTemplates.body')
  const schema: FormSchema = { subject: { label: subjectLabel, rules: [required(subjectLabel)] }, body: { label: bodyLabel, rules: [required(bodyLabel)] } }
  const form = useFormErrors(schema, { subject: templateDraft.subject, body: templateDraft.body })
  if (!editingTemplate) return null
  return (
    <div className="si-5044997e">
      <div className="module-card si-a118ca47">
        <div className="card-header si-9803f8d1">
          <h3>✏️ {t('emailTemplates.edit')}</h3>
          <button className="module-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="card-body">
          <FormField form={form} name="subject" groupClass="module-form-group" labelClassName="module-label" label={subjectLabel} required>
            {p => (
              <input
                {...p}
                className="module-input"
                value={templateDraft.subject}
                onChange={e => setTemplateDraft(prev => ({ ...prev, subject: e.target.value }))}
              />
            )}
          </FormField>
          <FormField form={form} name="body" groupClass="module-form-group" labelClassName="module-label" label={bodyLabel} required>
            {p => (
              <textarea
                {...p}
                className="module-input si-3f7753b6"
                rows={6}
                value={templateDraft.body}
                onChange={e => setTemplateDraft(prev => ({ ...prev, body: e.target.value }))}
              />
            )}
          </FormField>
          <div className="si-8d13495b">
            <button className="module-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button
              className="module-btn primary"
              disabled={savingTemplate}
              onClick={() => { if (form.validate()) onSave() }}
            >
              {savingTemplate ? '⏳' : t('emailTemplates.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default EmailTemplateEditModal
