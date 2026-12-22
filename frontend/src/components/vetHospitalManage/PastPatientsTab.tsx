import { useCallback, useEffect, useState } from 'react'
import { formatEarTag } from '../../utils/animalTag'
import type { TFunction } from 'i18next'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { useMasterData } from '../../context/MasterDataContext'
import { useSettings } from '../../context/SettingsContext'
import { downloadCsv } from '../../utils/downloadCsv'
import MergeProposal from './MergeProposal'

interface Patient { id: string; name: string; species: string; uniqueId: string; earTagId?: string; lastAt: string }
interface Entry { id: string; kind: string; at: string; title?: string; detail?: string; mistaken: boolean; writtenBy?: string }

/** Animals this clinic has written records for, and only those records - kept with no end date (VPR-026). */
export default function PastPatientsTab({ hospitalId, t }: { hospitalId: string; t: TFunction }) {
  const { speciesLabel } = useMasterData()
  const { formatDate } = useSettings()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [quiet, setQuiet] = useState(0)
  const [list, setList] = useState<{ items: Patient[]; total: number; pageSize: number } | null>(null)
  const [open, setOpen] = useState<Patient | null>(null)
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    apiService.getPastPatients(hospitalId, q.trim(), page, quiet)
      .then((r: any) => setList(r.data))
      .catch((err: unknown) => setError(userMessage(err, 'vetHospitalManage.past.loadFailed')))
  }, [hospitalId, q, page, quiet])
  useEffect(() => { const timer = setTimeout(load, 250); return () => clearTimeout(timer) }, [load])

  const show = (p: Patient) => {
    setOpen(p); setEntries(null); setError('')
    apiService.getPastPatientRecords(hospitalId, p.id)
      .then((r: any) => setEntries(r.data))
      .catch((err: unknown) => setError(userMessage(err, 'vetHospitalManage.past.loadFailed')))
  }

  const [exporting, setExporting] = useState(false)
  const exportAll = () => {
    if (exporting) return
    setExporting(true); setError('')
    apiService.exportPastPatients(hospitalId)
      .then((r: any) => downloadCsv('patients.csv',
        [t('vetHospitalManage.past.col.name'), t('vetHospitalManage.past.col.species'), 'ID', t('vetHospitalManage.past.col.tag'), t('vetHospitalManage.past.col.chip'), t('vetHospitalManage.past.col.owner'), t('vetHospitalManage.past.col.first'), t('vetHospitalManage.past.col.last'), t('vetHospitalManage.past.col.entries')],
        (r.data || []).map((p: any) => [p.name, speciesLabel(p.species, t), p.uniqueId, p.earTagId || '', p.microchipId || '', p.ownerName || '', p.firstAt, p.lastAt, p.entries])))
      .catch((err: unknown) => setError(userMessage(err, 'vetHospitalManage.past.exportFailed')))
      .finally(() => setExporting(false))
  }

  if (open) {
    return (
      <div>
        <button type="button" className="btn btn-secondary" onClick={() => { setOpen(null); setError('') }}>← {t('vetHospitalManage.past.back')}</button>
        <h3>{open.name} · {speciesLabel(open.species, t)} · {open.uniqueId}</h3>
        <MergeProposal hospitalId={hospitalId} animalId={open.id} t={t} />
        {error && <p role="alert" className="module-hint">{error}</p>}
        {!entries && !error && <p className="module-hint">{t('common.loading')}</p>}
        {entries?.map(e => (
          <div key={`${e.kind}-${e.id}`} className="card">
            <strong>{t(`vetHospitalManage.past.kinds.${e.kind}`)}{e.title ? ` · ${e.title}` : ''}</strong>
            <p className="module-hint">{[formatDate(e.at), e.writtenBy, e.mistaken ? t('vetHospitalManage.past.mistaken') : ''].filter(Boolean).join(' · ')}</p>
            {e.detail && <p>{e.detail}</p>}
          </div>
        ))}
      </div>
    )
  }

  const pages = list ? Math.ceil(list.total / list.pageSize) : 0
  return (
    <div>
      <p className="module-hint">{t('vetHospitalManage.past.hint')}</p>
      <button type="button" className="btn btn-secondary" aria-busy={exporting} onClick={exportAll}>{t('vetHospitalManage.past.export')}</button>
      <div className="form-group">
        <label className="form-label" htmlFor="past-q">{t('vetHospitalManage.past.search')}</label>
        <input id="past-q" className="form-input" value={q} onChange={e => { setQ(e.target.value); setPage(1) }} />
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="past-quiet">{t('vetHospitalManage.past.quiet')}</label>
        <select id="past-quiet" className="form-input" value={quiet} onChange={e => { setQuiet(Number(e.target.value)); setPage(1) }}>
          <option value={0}>{t('vetHospitalManage.past.quietAll')}</option>
          {[3, 6, 12, 24].map(m => <option key={m} value={m}>{t('vetHospitalManage.past.quietMonths', { months: m })}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="module-hint">{error}</p>}
      {list && list.items.length === 0 && <p className="module-hint">{t(quiet ? 'vetHospitalManage.past.quietNone' : q.trim() ? 'vetHospitalManage.past.noMatch' : 'vetHospitalManage.past.empty')}</p>}
      {list?.items.map(p => (
        <div key={p.id} className="card">
          <strong>{p.name}</strong> · {[speciesLabel(p.species, t), p.uniqueId, p.earTagId && formatEarTag(p.earTagId)].filter(Boolean).join(' · ')}
          <p className="module-hint">{t('vetHospitalManage.past.last', { date: formatDate(p.lastAt) })}</p>
          <button type="button" className="btn btn-secondary" onClick={() => show(p)}>{t('vetHospitalManage.past.view')}</button>
        </div>
      ))}
      {pages > 1 && (
        <div>
          <button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('vetHospitalManage.past.prev')}</button>{' '}
          {page} / {pages}{' '}
          <button type="button" className="btn btn-secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('vetHospitalManage.past.next')}</button>
        </div>
      )}
    </div>
  )
}
