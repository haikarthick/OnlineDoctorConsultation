import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import TreatmentCampaigns from './TreatmentCampaigns'

const t = ((key: string) => key) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'farmer' } }) }))
vi.mock('../context/SettingsContext', () => ({ useSettings: () => ({ formatDate: (d: string) => `D:${String(d).slice(0, 10)}` }) }))
const farmSpecies: any[] = []
const farmGroupTypes: any[] = []
vi.mock('../context/MasterDataContext', () => ({ useMasterData: () => ({ farmMaster: { species: farmSpecies, groupTypes: farmGroupTypes, classes: [] } }) }))

const create = vi.fn()
const update = vi.fn()
const api = {
  listEnterprises: vi.fn(), listCampaigns: vi.fn(), listAnimalGroups: vi.fn(), listEnterpriseMembers: vi.fn(),
  createCampaign: (...a: unknown[]) => create(...a), updateCampaign: (...a: unknown[]) => update(...a), deleteCampaign: vi.fn(),
}
vi.mock('../services/api', () => ({ default: new Proxy({}, { get: (_t, k: string) => (api as any)[k] }) }))

beforeEach(() => {
  vi.clearAllMocks()
  farmSpecies.splice(0, farmSpecies.length)
  farmGroupTypes.splice(0, farmGroupTypes.length)
  api.listEnterprises.mockResolvedValue({ data: { items: [{ id: 'f1', name: 'Farm', ownerId: 'u1' }] } })
  api.listCampaigns.mockResolvedValue({ data: { items: [
    { id: 'c1', name: 'FMD round', campaignType: 'vaccination', status: 'in_progress', groupName: 'Herd A', productUsed: 'FMD vaccine', dosage: '2 ml', targetCount: 40, completedCount: 10, scheduledDate: '2026-11-20' },
    { id: 'c2', name: 'Dip', campaignType: 'dipping', status: 'planned', targetCount: 0, completedCount: 0 },
  ] } })
  api.listAnimalGroups.mockResolvedValue({ data: { items: [{ id: 'g1', name: 'Herd A', currentCount: 40 }] } })
  api.listEnterpriseMembers.mockResolvedValue({ data: [] })
  create.mockResolvedValue({})
  update.mockResolvedValue({})
})

describe('TreatmentCampaigns', () => {
  it('shows cards with the treated count the server really returns', async () => {
    const { container } = render(<TreatmentCampaigns />)
    await screen.findByText(/FMD round/)
    expect(container.querySelectorAll('.camp-card')).toHaveLength(2)
    expect(screen.getByText('10/40')).toBeTruthy()
    expect(screen.getByText('FMD vaccine')).toBeTruthy()
    expect(container.querySelector('.camp-progress-5')).not.toBeNull() // 10 of 40 = 25% = step 5
  })

  it('creates with the field names the server accepts (groupId, productUsed) and fills the head count from the group', async () => {
    render(<TreatmentCampaigns />)
    await screen.findByText(/FMD round/)
    fireEvent.click(screen.getByText('treatmentCampaigns.newCampaign'))
    fireEvent.change(await screen.findByLabelText('treatmentCampaigns.modal.name'), { target: { value: 'Deworm round' } })
    fireEvent.click(screen.getByRole('button', { name: /mobileUi.step.next/ }))
    fireEvent.change(await screen.findByLabelText('treatmentCampaigns.modal.group'), { target: { value: 'g1' } })
    fireEvent.change(screen.getByLabelText('treatmentCampaigns.modal.medication'), { target: { value: 'Albendazole' } })
    fireEvent.click(screen.getByRole('button', { name: /mobileUi.step.next/ }))
    fireEvent.click(screen.getByRole('button', { name: 'treatmentCampaigns.modal.createBtn' }))
    await waitFor(() => expect(create).toHaveBeenCalled())
    const sent = create.mock.calls[0][0]
    expect(sent).toMatchObject({ enterpriseId: 'f1', name: 'Deworm round', campaignType: 'vaccination', groupId: 'g1', productUsed: 'Albendazole', targetCount: 40 })
    expect(sent).not.toHaveProperty('targetGroupId')
    expect(sent).not.toHaveProperty('medication')
  })

  it('"Mark done" opens the progress step so the real number treated is entered', async () => {
    render(<TreatmentCampaigns />)
    await screen.findByText(/FMD round/)
    fireEvent.click(screen.getAllByText('treatmentCampaigns.markDone')[0])
    expect(await screen.findByLabelText('treatmentCampaigns.modal.completedCount')).toBeTruthy()
  })

  async function openWithdrawal(type: string, groupId: string) {
    render(<TreatmentCampaigns />)
    await screen.findByText(/FMD round/)
    fireEvent.click(screen.getByText('treatmentCampaigns.newCampaign'))
    fireEvent.change(await screen.findByLabelText('treatmentCampaigns.modal.name'), { target: { value: 'Round' } })
    fireEvent.change(screen.getByLabelText('treatmentCampaigns.modal.type'), { target: { value: type } })
    fireEvent.click(screen.getByRole('button', { name: /mobileUi.step.next/ }))
    fireEvent.change(await screen.findByLabelText('treatmentCampaigns.modal.group'), { target: { value: groupId } })
  }

  describe('the label waiting days (HP-034 / HP-039)', () => {
    beforeEach(() => {
      farmSpecies.splice(0, farmSpecies.length,
        { code: 'chicken', producesMilk: false, producesEggs: true, isFoodProducing: true },
        { code: 'dog', producesMilk: false, producesEggs: false, isFoodProducing: false },
        { code: 'cattle', producesMilk: true, producesEggs: false, isFoodProducing: true })
      api.listAnimalGroups.mockResolvedValue({ data: { items: [
        { id: 'g1', name: 'Layers', currentCount: 500, species: 'chicken' },
        { id: 'g2', name: 'Kennel', currentCount: 6, species: 'dog' },
        { id: 'g3', name: 'Herd A', currentCount: 40, species: 'cattle' },
      ] } })
    })

    it('a layer flock is asked for egg days, not milk days', async () => {
      await openWithdrawal('deworming', 'g1')
      const box = await screen.findByTestId('camp-withdrawal')
      expect(box.textContent).toContain('treatmentCampaigns.modal.eggDays')
      expect(box.textContent).not.toContain('treatmentCampaigns.modal.milk')
      expect(box.textContent).toContain('treatmentCampaigns.modal.labelHint')
    })

    it('a dairy herd is asked for milk days; a kennel gives neither, so no milk or egg field is shown', async () => {
      await openWithdrawal('treatment', 'g3')
      expect((await screen.findByTestId('camp-withdrawal')).textContent).toContain('treatmentCampaigns.modal.milkOnlyDays')
      fireEvent.change(screen.getByLabelText('treatmentCampaigns.modal.group'), { target: { value: 'g2' } })
      const box = screen.getByTestId('camp-withdrawal')
      expect(box.textContent).not.toContain('treatmentCampaigns.modal.milk')
      expect(box.textContent).not.toContain('treatmentCampaigns.modal.eggDays')
      expect(box.textContent).toContain('treatmentCampaigns.modal.meatDays')
    })

    it('HP-041: "not for milking or laying animals" replaces the milk days with a hold until cleared and is sent to the server', async () => {
      await openWithdrawal('treatment', 'g3')
      const tick = (await screen.findByTestId('camp-not-for-milk')).querySelector('input') as HTMLInputElement
      expect(screen.getByTestId('camp-not-for-milk').textContent).toContain('treatmentCampaigns.modal.notForMilk')
      fireEvent.click(tick)
      expect(screen.getByTestId('camp-held-open').textContent).toContain('treatmentCampaigns.modal.heldOpenHint')
      expect(screen.getByTestId('camp-withdrawal').textContent).not.toContain('treatmentCampaigns.modal.milkOnlyDays')
      fireEvent.click(screen.getByRole('button', { name: /mobileUi.step.next/ }))
      fireEvent.click(screen.getByRole('button', { name: 'treatmentCampaigns.modal.createBtn' }))
      await waitFor(() => expect(create).toHaveBeenCalled())
      expect(create.mock.calls[0][0]).toMatchObject({ groupId: 'g3', notForMilkOrEggs: true, withdrawalMilkDays: 0 })
    })

    it('HP-041: a layer flock is asked about laying birds; a kennel is never asked', async () => {
      await openWithdrawal('deworming', 'g1')
      expect((await screen.findByTestId('camp-not-for-milk')).textContent).toContain('treatmentCampaigns.modal.notForEggs')
      fireEvent.change(screen.getByLabelText('treatmentCampaigns.modal.group'), { target: { value: 'g2' } })
      expect(screen.queryByTestId('camp-not-for-milk')).toBeNull()
    })

    it('HP-041 audit 2026-12-31: a broiler batch is never asked about laying birds (the stage decides, as on the server)', async () => {
      farmGroupTypes.push({ speciesCode: 'chicken', farmSegment: null, value: 'broilers', managementMode: 'batch', suggestedClass: null, yieldsMilk: false, yieldsEggs: false, sortOrder: 1 })
      api.listAnimalGroups.mockResolvedValue({ data: { items: [{ id: 'g4', name: 'Broilers', currentCount: 900, species: 'chicken', groupType: 'broilers', managementMode: 'batch' }] } })
      await openWithdrawal('deworming', 'g4')
      expect((await screen.findByTestId('camp-withdrawal')).textContent).not.toContain('treatmentCampaigns.modal.notForEggs')
      expect(screen.queryByTestId('camp-not-for-milk')).toBeNull()
    })

    it('a vaccination or hoof trimming asks the days as optional; a weighing does not ask them', async () => {
      await openWithdrawal('hoof_trimming', 'g3')
      expect((await screen.findByTestId('camp-withdrawal')).textContent).toContain('treatmentCampaigns.modal.optionalHint')
      fireEvent.click(screen.getByRole('button', { name: /mobileUi.step.back/ }))
      fireEvent.change(await screen.findByLabelText('treatmentCampaigns.modal.type'), { target: { value: 'weighing' } })
      fireEvent.click(screen.getByRole('button', { name: /mobileUi.step.next/ }))
      await screen.findByLabelText('treatmentCampaigns.modal.group')
      expect(screen.queryByTestId('camp-withdrawal')).toBeNull()
    })
  })

  it('offers no create / edit buttons to someone whose role cannot (a worker)', async () => {
    api.listEnterprises.mockResolvedValue({ data: { items: [{ id: 'f1', name: 'Farm', ownerId: 'someone-else' }] } })
    api.listEnterpriseMembers.mockResolvedValue({ data: [{ userId: 'u1', role: 'worker' }] })
    render(<TreatmentCampaigns />)
    await screen.findByText(/FMD round/)
    expect(screen.queryByText('treatmentCampaigns.newCampaign')).toBeNull()
    expect(screen.queryByText('common.edit')).toBeNull()
  })
})
