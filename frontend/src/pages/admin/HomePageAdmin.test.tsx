import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

/** Admin > Home page and brand: live counts beside their minimums, testimonials only with consent (home-page-ledger). */
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: any) => (o?.field ? `${o.field} ${k}` : k) }) }))
const api = vi.hoisted(() => ({
  getBrandSettings: vi.fn(), saveBrandSettings: vi.fn(), getHomeOptions: vi.fn(), saveHomeOptions: vi.fn(), getHomeLiveCounts: vi.fn(),
  listHomeTestimonials: vi.fn(), createHomeTestimonial: vi.fn(), updateHomeTestimonial: vi.fn(), deleteHomeTestimonial: vi.fn(),
}))
vi.mock('../../services/api', () => ({ default: api }))
import HomePageAdmin from './HomePageAdmin'

const row = (key: string, kind: string, value: string, label: string, group = 'Live numbers') => ({ key, kind, value, label, group, help: '', default: value })

describe('Home page and brand (admin)', () => {
  beforeEach(() => {
    Object.values(api).forEach(f => f.mockReset())
    api.getBrandSettings.mockResolvedValue({ data: [row('brand.cin', 'text', 'U46101TN2025OPC176006', 'CIN', 'Company')] })
    api.getHomeOptions.mockResolvedValue({ data: [row('home.stats.enabled', 'bool', 'false', 'Show live numbers on the home page'), row('home.stats.minFarms', 'number', '25', 'Show the number of farms from')] })
    api.getHomeLiveCounts.mockResolvedValue({ data: { farms: 7, listings: 0, sellers: 0, vets: 0, cities: 0 } })
    api.listHomeTestimonials.mockResolvedValue({ data: [] })
  })

  it('shows the brand record, the switch, and today\'s real count beside each minimum', async () => {
    render(<HomePageAdmin />)
    expect(await screen.findByDisplayValue('U46101TN2025OPC176006')).toBeTruthy()
    expect(await screen.findByText('Today: 7.')).toBeTruthy()
    expect(screen.getByText(/No testimonials yet/)).toBeTruthy()
  })

  it('will not publish a testimonial until the person\'s consent is ticked, and says why', async () => {
    render(<HomePageAdmin />)
    fireEvent.click(await screen.findByText('Add a testimonial'))
    fireEvent.change(screen.getByLabelText(/Their words/), { target: { value: 'The vaccine reminders saved my calves' } })
    fireEvent.change(screen.getByLabelText(/Name shown/), { target: { value: 'Ravi K.' } })
    fireEvent.click(screen.getByLabelText('Publish on the home page'))
    fireEvent.click(screen.getByText('Save testimonial'))
    expect(await screen.findByText(/before publishing/)).toBeTruthy()
    expect(api.createHomeTestimonial).not.toHaveBeenCalled()

    fireEvent.click(screen.getByLabelText(/The person agreed/))
    api.createHomeTestimonial.mockResolvedValue({ data: {} })
    fireEvent.click(screen.getByText('Save testimonial'))
    await waitFor(() => expect(api.createHomeTestimonial).toHaveBeenCalledWith(expect.objectContaining({ consentConfirmed: true, published: true, personName: 'Ravi K.' })))
    expect(await screen.findByText('Testimonial added.')).toBeTruthy()
  })

  it('an empty form tells the admin what to fill in instead of doing nothing', async () => {
    render(<HomePageAdmin />)
    fireEvent.click(await screen.findByText('Add a testimonial'))
    fireEvent.click(screen.getByText('Save testimonial'))
    expect((await screen.findAllByText(/forms.required/)).length).toBeGreaterThan(0)
    expect(api.createHomeTestimonial).not.toHaveBeenCalled()
  })
})
