import React from 'react'
import { useTranslation } from 'react-i18next'
import './AuthorLine.css'

/**
 * The one line that says a record was entered by platform support on the person's behalf (EN-16, VPR-201 / 225). Every screen that lists
 * records, bookings or farm entries uses this, so no role gets its own wording. Renders nothing for an ordinary record.
 */
export const AuthorLine: React.FC<{ row: { enteredByAdmin?: boolean; enteredBy?: string; enteredFor?: string } | null | undefined }> = ({ row }) => {
  const { t } = useTranslation()
  if (!row?.enteredByAdmin) return null
  return <span className="author-line" role="note">{t('accountAccess.enteredBy', { name: row.enteredBy || '', person: row.enteredFor || '' })}</span>
}

export default AuthorLine
