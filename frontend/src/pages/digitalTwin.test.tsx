import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import DigitalTwinPage from './DigitalTwin'

const t = ((key: string, o?: any) => (o && o.name ? `${key}:${o.name}` : key)) as any
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }))
const navigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }))
let role: string | null = 'owner'
vi.mock('../hooks/useMyFarmRole', () => ({ useMyFarmRole: () => role }))

const api = {
  listEnterprises: vi.fn(), getDigitalTwinDashboard: vi.fn(), listDigitalTwins: vi.fn(), listSimulations: vi.fn(),
  createDigitalTwin: vi.fn(), runSimulation: vi.fn(), getSimulation: vi.fn(), updateDigitalTwin: vi.fn(),
  deleteDigitalTwin: vi.fn(), deleteSimulation: vi.fn(),
}
vi.mock('../services/api', () => ({ default: new Proxy({}, { get: (_t, k: string) => (api as any)[k] }) }))

// Exactly what the server sends (backend DigitalTwinService.getDashboard / mapTwin / mapSimulation).
const farmNow = {
  asOf: '2026-12-29T06:00:00.000Z', headCount: 12, individualAnimals: 12, batchHead: 0, bySpecies: [{ species: 'Cattle', count: 12 }],
  groups: 1, locations: 1, capacity: null, team: 2, workers: 2, vaccinationRecords: 6, vaccinatedHead: 6, vaccinationCoverage: 0.5,
  openHealthCases: 0, milkLitresPerDay: null, milkDaysRecorded: 0, feedKgPerDay: null, feedDaysRecorded: 0, feedStockKg: null,
  feedDaysLeft: null, avgDailyGainKg: null, animalsWeighed: 0, monthlyIncome: null, monthlyCost: null, financeMonths: 0,
  netChangePerMonth: null, populationEvents: 0,
}
const dashboard = (twins = 1) => ({
  data: { summary: { totalTwins: twins, totalSimulations: 0 }, byScenarioType: [], recentSimulations: [], farmNow,
    assumptions: { disease_spread: { infectionRate: 0.3, recoveryDays: 7, simulationDays: 60, initialInfected: 1 }, financial_forecast: { growthRate: 0, costGrowthRate: 0, months: 12 }, capacity_planning: { months: 24 } } },
})
const twin = { id: 't1', enterpriseId: 'e1', name: 'Farm twin', twinType: 'farm', currentState: {}, simulationCount: 0, createdAt: '2026-12-29', updatedAt: '2026-12-29' }

beforeEach(() => {
  vi.clearAllMocks()
  role = 'owner'
  api.listEnterprises.mockResolvedValue({ data: { items: [{ id: 'e1', name: 'Green Farm' }] } })
  api.getDigitalTwinDashboard.mockResolvedValue(dashboard())
  api.listDigitalTwins.mockResolvedValue({ data: { items: [twin], total: 1 } })
  api.listSimulations.mockResolvedValue({ data: { items: [], total: 0 } })
})

describe('Digital Twin page', () => {
  it('shows the farm as its records describe it, and "not recorded yet" where there is nothing', async () => {
    const { container } = render(<DigitalTwinPage />)
    await screen.findByText('digitalTwin.farmNowTitle')
    expect(container.querySelector('[data-metric="animals"] .dt-metric-value')?.textContent).toBe('12')
    expect(container.querySelector('[data-metric="vaccination"] .dt-metric-value')?.textContent).toBe('50%')
    expect(container.querySelector('[data-metric="milk"] .dt-metric-value')?.textContent).toBe('digitalTwin.notRecorded')
    expect(container.querySelector('[data-metric="income"]')?.classList.contains('dt-metric-empty')).toBe(true)
    expect(container.innerHTML).not.toMatch(/style=/)
  })

  it('a farm with no twin offers to make one in one tap, named after the farm', async () => {
    api.listDigitalTwins.mockResolvedValue({ data: { items: [], total: 0 } })
    api.getDigitalTwinDashboard.mockResolvedValue(dashboard(0))
    api.createDigitalTwin.mockResolvedValue({ data: twin })
    render(<DigitalTwinPage />)
    fireEvent.click(await screen.findByText('digitalTwin.makeTwin'))
    await waitFor(() => expect(api.createDigitalTwin).toHaveBeenCalledWith('e1', { name: 'digitalTwin.defaultTwinName', twinType: 'farm', description: undefined }))
    expect(await screen.findByText('digitalTwin.twinCreated')).toBeTruthy()
  })

  it('a farm viewer is told who can make a twin instead of getting a button', async () => {
    role = 'viewer'
    api.listDigitalTwins.mockResolvedValue({ data: { items: [], total: 0 } })
    render(<DigitalTwinPage />)
    expect(await screen.findByText('digitalTwin.viewerCannotCreate')).toBeTruthy()
    expect(screen.queryByText('digitalTwin.makeTwin')).toBeNull()
  })

  it('a plan starts from the records, sends only what the person changed, and shows the result', async () => {
    api.runSimulation.mockResolvedValue({ data: {
      id: 's1', twinId: 't1', enterpriseId: 'e1', name: 'Monsoon', scenarioType: 'disease_spread', parameters: {}, inputState: {}, status: 'completed', createdAt: '2026-12-29',
      outcomeSummary: { peakSick: 4, peakDay: 9, totalFallSick: 5, neverSick: 7, protectedByVaccination: 6 },
      resultData: { rows: [{ day: 1, atRisk: 5, sick: 1, recovered: 0 }], summary: { peakSick: 4, peakDay: 9, totalFallSick: 5, neverSick: 7, protectedByVaccination: 6 }, totalRows: 1,
        inputs: { animals: { value: 12, source: 'records' }, recoveryDays: { value: 10, source: 'entered' } } },
    } })
    render(<DigitalTwinPage />)
    fireEvent.click(await screen.findByText('digitalTwin.tabs.plans'))
    const animals = await screen.findByLabelText(/digitalTwin.param.animals.label/) as HTMLInputElement
    expect(animals.value).toBe('12')
    expect((screen.getByLabelText(/digitalTwin.param.vaccinationRate.label/) as HTMLInputElement).value).toBe('50')
    fireEvent.change(screen.getByLabelText(/digitalTwin.param.recoveryDays.label/), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText(/digitalTwin.planName/), { target: { value: 'Monsoon' } })
    fireEvent.click(screen.getByText('digitalTwin.runPlan'))
    await waitFor(() => expect(api.runSimulation).toHaveBeenCalledWith('e1', { twinId: 't1', name: 'Monsoon', scenarioType: 'disease_spread', parameters: { recoveryDays: 10 } }))
    expect(await screen.findByText('digitalTwin.resultTitle:Monsoon')).toBeTruthy()
    expect(screen.getByText('digitalTwin.summary.peakSick')).toBeTruthy()
    expect(document.querySelector('.dt-inputs .dt-src-records')?.textContent).toBe('digitalTwin.source.records')
  })

  it('run is never a dead button: a missing number is marked on its field and nothing is sent', async () => {
    render(<DigitalTwinPage />)
    fireEvent.click(await screen.findByText('digitalTwin.tabs.plans'))
    fireEvent.click(await screen.findByText('digitalTwin.scenarios.financial_forecast.label'))
    fireEvent.change(screen.getByLabelText(/digitalTwin.planName/), { target: { value: 'Money' } })
    fireEvent.click(screen.getByText('digitalTwin.runPlan'))
    await waitFor(() => expect(screen.getByLabelText(/digitalTwin.param.monthlyRevenue.label/).getAttribute('aria-invalid')).toBe('true'))
    expect(api.runSimulation).not.toHaveBeenCalled()
  })

  it('a refusal from the server is shown in words, never a status code', async () => {
    api.runSimulation.mockRejectedValue({ response: { status: 403, data: { message: 'You do not have access to this farm record.' } } })
    render(<DigitalTwinPage />)
    fireEvent.click(await screen.findByText('digitalTwin.tabs.plans'))
    fireEvent.change(await screen.findByLabelText(/digitalTwin.planName/), { target: { value: 'P' } })
    fireEvent.click(screen.getByText('digitalTwin.runPlan'))
    expect(await screen.findByText(/You do not have access to this farm record/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/403|status code/)
  })

  it('someone on no farm is told why and where to go', async () => {
    api.listEnterprises.mockResolvedValue({ data: { items: [] } })
    render(<DigitalTwinPage />)
    fireEvent.click(await screen.findByText('digitalTwin.goToFarms'))
    expect(navigate).toHaveBeenCalledWith('/enterprises')
  })

  it('a failed load says so and offers to try again', async () => {
    api.getDigitalTwinDashboard.mockRejectedValueOnce({ response: { status: 500, data: {} } })
    render(<DigitalTwinPage />)
    fireEvent.click(await screen.findByText('digitalTwin.tryAgain'))
    await screen.findByText('digitalTwin.farmNowTitle')
  })
})
