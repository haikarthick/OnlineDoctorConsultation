import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { useFormErrors, FormField, FormErrorSummary, required, email, type FormSchema } from './index'
import ForgotPassword from '../pages/ForgotPassword'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: { count?: number }) => (o?.count !== undefined ? `${key}:${o.count}` : key) }),
}))
vi.mock('../services/api', () => ({ default: { forgotPassword: vi.fn().mockResolvedValue({}) } }))

function Demo() {
  const [v, setV] = useState({ name: '', mail: '' })
  const schema: FormSchema = {
    name: { label: 'Name', rules: [required('Name')] },
    mail: { label: 'Mail', rules: [required('Mail'), email] },
  }
  const form = useFormErrors(schema, v)
  return (
    <form noValidate onSubmit={e => { e.preventDefault(); form.validate() }}>
      <FormField form={form} name="name" label="Name" required>{p => <input {...p} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} />}</FormField>
      <FormField form={form} name="mail" label="Mail" required>{p => <input {...p} value={v.mail} onChange={e => setV({ ...v, mail: e.target.value })} />}</FormField>
      <FormErrorSummary form={form} />
      <button type="submit">go</button>
    </form>
  )
}

describe('useFormErrors', () => {
  let scroll: ReturnType<typeof vi.fn>
  beforeEach(() => {
    scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll as unknown as typeof Element.prototype.scrollIntoView
  })
  afterEach(() => { vi.useRealTimers() })

  it('lists two or more problems as tap targets that jump to the field', () => {
    render(<Demo />)
    fireEvent.click(screen.getByText('go'))
    expect(screen.getByRole('alert')).toHaveTextContent('forms.summary:2')
    scroll.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /Mail/ }))
    expect(scroll).toHaveBeenCalled()
  })

  it('scrolls smoothly normally, and without animation when the person asked for reduced motion (FRM-014)', async () => {
    vi.useFakeTimers()
    render(<Demo />)
    fireEvent.click(screen.getByText('go'))
    await vi.runAllTimersAsync()
    expect(scroll).toHaveBeenLastCalledWith({ block: 'start', behavior: 'smooth' })

    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia
    fireEvent.click(screen.getByText('go'))
    await vi.runAllTimersAsync()
    expect(scroll).toHaveBeenLastCalledWith({ block: 'start', behavior: 'auto' })
  })

  it('one problem needs no list: the field itself carries the message', () => {
    render(<Demo />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Jane' } })
    fireEvent.click(screen.getByText('go'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByRole('textbox')[1]).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('ForgotPassword on the pattern (FRM-016)', () => {
  it('pressing Send with an empty or wrong email says what to enter and sends nothing', async () => {
    const api = (await import('../services/api')).default as unknown as { forgotPassword: ReturnType<typeof vi.fn> }
    render(<MemoryRouter><ForgotPassword onGoToLogin={() => {}} /></MemoryRouter>)
    const send = screen.getByRole('button', { name: 'forgotPassword.sendLink' })
    expect(send).not.toBeDisabled()
    fireEvent.click(send)
    expect(screen.getByLabelText(/forgotPassword.emailLabel/)).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(screen.getByLabelText(/forgotPassword.emailLabel/), { target: { value: 'nope' } })
    fireEvent.click(send)
    expect(screen.getByText('forms.email')).toBeInTheDocument()
    expect(api.forgotPassword).not.toHaveBeenCalled()
  })
})
