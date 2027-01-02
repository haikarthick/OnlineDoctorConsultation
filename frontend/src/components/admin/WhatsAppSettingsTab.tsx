import React, { useCallback, useEffect, useState } from 'react'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'
import { appLocale } from '../../utils/appLocale'
import { missingChannelDetails, notSendingYet } from './channelReady'

interface Row { key: string; value: string | null; isSecret: boolean; isSet: boolean }
interface Template { key: string; about: string; blanks: string[]; texts: Record<string, string> }
interface LogRow { to: string; template: string; status: string; error: string | null; createdAt: string; clinic?: string }
interface Data { settings: Row[]; templates: Template[]; log: LogRow[]; month: Record<string, number> }

const PROVIDERS: Array<[string, string, Array<[string, string]>]> = [
  ['meta', 'Meta (WhatsApp Cloud API)', [['whatsapp.meta.phoneNumberId', 'Phone number id'], ['whatsapp.meta.accessToken', 'Permanent access token'], ['whatsapp.meta.apiVersion', 'API version']]],
  ['msg91', 'MSG91', [['whatsapp.msg91.authKey', 'Auth key'], ['whatsapp.msg91.number', 'WhatsApp number, with country code'], ['whatsapp.msg91.namespace', 'Template namespace']]],
  ['twilio', 'Twilio', [['whatsapp.twilio.accountSid', 'Account SID'], ['whatsapp.twilio.authToken', 'Auth token'], ['whatsapp.twilio.from', 'WhatsApp sender number, with country code']]],
  ['log', 'Test only (nothing is sent)', []],
]
const LANGUAGES: Array<[string, string]> = [['en', 'English'], ['hi', 'Hindi'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['ta', 'Tamil'], ['te', 'Telugu']]
const OUTCOME: Record<string, string> = { sent: 'Sent', logged: 'Test, not sent', skipped: 'Not sent', failed: 'Failed' }

/** Admin -> SMS Settings -> WhatsApp (VPR-154). Once the provider account is bought, the details are typed here and reminders go out - no deploy. */
const WhatsAppSettingsTab: React.FC = () => {
  const [data, setData] = useState<Data | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [test, setTest] = useState({ to: '', template: 'appointment' })
  const [language, setLanguage] = useState('en')

  const load = useCallback(async () => {
    try { setData((await apiService.getWhatsAppSettings()).data); setEdits({}); setError('') } catch (err) { setError(userMessage(err)) }
  }, [])
  useEffect(() => { void load() }, [load])

  if (!data) return error ? <div className="alert alert-error" role="alert">{error}</div> : <div className="loading-spinner" />
  const row = (k: string) => data.settings.find(s => s.key === k)
  const value = (k: string) => (k in edits ? edits[k] : row(k)?.value ?? '')
  const set = (k: string, v: string) => { setEdits(p => ({ ...p, [k]: v })); setMessage('') }
  const enabled = value('whatsapp.enabled') === 'true'
  const provider = value('whatsapp.provider') || 'meta'
  const languages = value('whatsapp.languages').split(',').map(x => x.trim()).filter(Boolean)
  const dirty = Object.keys(edits).length > 0
  const savedOn = row('whatsapp.enabled')?.value === 'true'
  const missing = missingChannelDetails('whatsapp', row('whatsapp.provider')?.value || 'meta', data.settings)
  const run = async (work: () => Promise<string>) => {
    setBusy(true); setError(''); setMessage('')
    try { const said = await work(); await load(); setMessage(said) } catch (err) { setError(userMessage(err)) } finally { setBusy(false) }
  }
  const save = () => run(async () => { await apiService.saveWhatsAppSettings(edits); return 'Saved.' })
  const sendTest = () => run(async () => {
    const o = (await apiService.testWhatsApp(test.to, test.template)).data
    return o.status === 'sent' ? 'The provider accepted the test message. Check the phone.' : o.status === 'logged' ? 'Test provider: the message was written to the log, nothing was sent.' : `Not sent. ${o.reason || ''}`
  })
  const input = (k: string, label: string) => (
    <div className="form-group" key={k}>
      <label htmlFor={k}>{label}</label>
      <input id={k} className="module-input" autoComplete="off" type={row(k)?.isSecret ? 'password' : 'text'} value={value(k)} onChange={e => set(k, e.target.value)}
        placeholder={row(k)?.isSecret ? (row(k)?.isSet ? 'Saved. Leave empty to keep it.' : 'Not entered yet') : ''} />
    </div>
  )
  return (
    <div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {message && <div className="alert alert-success" role="status">{message}</div>}
      <div className={`sms-status ${savedOn && missing.length === 0 ? 'is-on' : 'is-off'}`} role="status">
        {!savedOn ? 'WhatsApp reminders are off. Reminders still go out in the app and by email.'
          : missing.length ? notSendingYet(missing) : 'WhatsApp reminders are on.'}
      </div>
      <p className="field-hint">A reminder goes out on WhatsApp only to a person who switched it on in their own Settings, and only within the monthly number of the clinic&apos;s plan. This month: {data.month.sent || 0} sent, {data.month.failed || 0} failed, {data.month.skipped || 0} not sent.</p>
      <section className="card sms-card">
        <label className="sms-switch"><input type="checkbox" checked={enabled} onChange={e => set('whatsapp.enabled', e.target.checked ? 'true' : 'false')} /><span>Send WhatsApp reminders</span></label>
        <div className="form-group">
          <label htmlFor="wa-provider">Provider</label>
          <select id="wa-provider" className="module-input" value={provider} onChange={e => set('whatsapp.provider', e.target.value)}>{PROVIDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
        {PROVIDERS.find(([k]) => k === provider)?.[2].map(([k, l]) => input(k, l))}
      </section>
      <section className="card sms-card">
        <h2 className="sms-section-title">Approved templates</h2>
        <p className="field-hint">WhatsApp only sends wording it has approved. Copy each text below into your provider&apos;s template form (category: Utility), use the same template name for every language, then type that name here{provider === 'twilio' ? ' (for Twilio: the content SID)' : ''}. A reminder with no name here is not sent on WhatsApp.</p>
        <div className="form-group">
          <label htmlFor="wa-lang">Show the text in</label>
          <select id="wa-lang" className="module-input" value={language} onChange={e => setLanguage(e.target.value)}>{LANGUAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
        {data.templates.map(x => (
          <div key={x.key}>
            {input(`whatsapp.template.${x.key}`, x.about)}
            <p className="field-hint" lang={language}>{x.texts[language]}</p>
          </div>
        ))}
        <fieldset className="form-group">
          <legend>Languages your templates are approved in (everyone else gets English)</legend>
          {LANGUAGES.map(([k, l]) => (
            <label key={k} className="sms-switch"><input type="checkbox" disabled={k === 'en'} checked={k === 'en' || languages.includes(k)}
              onChange={e => set('whatsapp.languages', ['en', ...LANGUAGES.map(x => x[0]).filter(c => c !== 'en' && (c === k ? e.target.checked : languages.includes(c)))].join(','))} /><span>{l}</span></label>
          ))}
        </fieldset>
      </section>
      <div className="sms-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => (dirty ? save() : setMessage('There is nothing new to save.'))}>{busy ? 'Working...' : 'Save'}</button>
        {dirty && <span className="field-hint">Not saved yet.</span>}
      </div>
      <section className="card sms-card">
        <h2 className="sms-section-title">Send a test</h2>
        <div className="form-group"><label htmlFor="wa-to">Mobile number</label><input id="wa-to" className="module-input" inputMode="tel" value={test.to} onChange={e => setTest(p => ({ ...p, to: e.target.value }))} placeholder="98765 43210" /></div>
        <div className="form-group"><label htmlFor="wa-tpl">Reminder</label><select id="wa-tpl" className="module-input" value={test.template} onChange={e => setTest(p => ({ ...p, template: e.target.value }))}>{data.templates.map(x => <option key={x.key} value={x.key}>{x.about}</option>)}</select></div>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => (dirty ? setError('Save your changes first, so the test uses them.') : !test.to.trim() ? setError('Type the mobile number the test should go to.') : void sendTest())}>Send test</button>
      </section>
      <section className="card sms-card">
        <h2 className="sms-section-title">Last 50</h2>
        {data.log.length === 0 ? <p className="field-hint">Nothing yet.</p> : (
          <div className="sms-log">
            {data.log.map((l, i) => (
              <div key={`${l.createdAt}-${i}`} className="sms-log-row">
                <span className="sms-log-when">{new Date(l.createdAt).toLocaleString(appLocale())}</span><span>{l.to}</span><span>{l.clinic || ''}</span>
                <span className={`sms-log-status is-${l.status}`}>{OUTCOME[l.status] || l.status}</span>{l.error && <span className="sms-log-error">{l.error}</span>}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export default WhatsAppSettingsTab
