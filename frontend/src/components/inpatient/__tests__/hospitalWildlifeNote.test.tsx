import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { InpatientCard } from '../InpatientCard'
import { MedicalHistoryModal } from '../MedicalHistoryModal'
import CaseDetailModal from '../../hospitalWorkflow/CaseDetailModal'
import QueueList from '../../hospitalWorkflow/QueueList'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) }))
vi.mock('../../treatments/WithdrawalBanner', () => ({ default: () => null }))
vi.mock('../../prescription/RxSummaryList', () => ({ default: () => null }))
vi.mock('../../../services/api', () => ({
  apiService: { get: vi.fn().mockResolvedValue({ data: { data: { names: ['peacock'], note: {} } } }) },
}))

const t = ((k: string) => k) as unknown as TFunction
const fmt = (d: unknown) => String(d ?? '')
const speciesLabel = (s?: string) => s || ''

/** HP-042 (owner approved 2026-12-31): a rescued wild animal on the hospital screens is handed to the forest department. */
describe('HP-042 protected-wildlife note on the hospital screens', () => {
  it('the inpatient card of an admitted peacock carries the note; a dog does not', async () => {
    const p = { id: 'ip1', animal_name: 'Mor', animal_species: 'Peacock', status: 'admitted' }
    const { unmount } = render(<InpatientCard p={p} t={t} formatDateTime={fmt} formatCurrency={fmt} speciesLabel={speciesLabel}
      onShowVitals={() => undefined} onShowVitalsHistory={() => undefined} onLoadMedicalHistory={() => undefined} onStatusChange={() => undefined} />)
    expect(await screen.findByTestId('protected-wildlife-note')).toBeTruthy()
    unmount()
    render(<InpatientCard p={{ ...p, animal_species: 'Dog' }} t={t} formatDateTime={fmt} formatCurrency={fmt} speciesLabel={speciesLabel}
      onShowVitals={() => undefined} onShowVitalsHistory={() => undefined} onLoadMedicalHistory={() => undefined} onStatusChange={() => undefined} />)
    await new Promise(r => setTimeout(r, 0))
    expect(screen.queryByTestId('protected-wildlife-note')).toBeNull()
  })

  it('the inpatient medical history shows it', async () => {
    render(<MedicalHistoryModal patient={{ animal_name: 'Mor' }} medicalHistory={{ animal: { id: 'a1', name: 'Mor', species: 'Peacock' }, allergies: [], recentRecords: [], recentPrescriptions: [], recentVaccinations: [] }}
      loadingHistory={false} historyError="" t={t} formatDateTime={fmt} speciesLabel={speciesLabel} onClose={() => undefined} />)
    expect(await screen.findByTestId('protected-wildlife-note')).toBeTruthy()
  })

  it('the hospital case detail shows it', async () => {
    const props: any = {
      selectedCase: { id: 'c1', animal_name: 'Mor', current_stage: 'treatment', transitions: [] }, setSelectedCase: () => undefined,
      caseMedicalSummary: { animal: { id: 'a1', name: 'Mor', species: 'Peacock' }, allergies: [], recentRecords: [], recentPrescriptions: [], recentVaccinations: [] },
      t, formatDateTime: fmt, onAdvanceStage: () => undefined,
    }
    render(<CaseDetailModal {...props} />)
    expect(await screen.findByTestId('protected-wildlife-note')).toBeTruthy()
  })

  it('the hospital queue row, which has its own Discharge button, shows it', async () => {
    const q = { id: 'q1', queue_number: 3, animal_name: 'Mor', animal_species: 'Peacock', status: 'in_progress' }
    render(<QueueList queue={[q]} queueStatusFilter="" t={t} speciesLabel={speciesLabel} formatDateTime={fmt}
      onTriage={() => undefined} onStatusChange={() => undefined} clinical canTriage />)
    expect(await screen.findByTestId('protected-wildlife-note')).toBeTruthy()
  })
})
