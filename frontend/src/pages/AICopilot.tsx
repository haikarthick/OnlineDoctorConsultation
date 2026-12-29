import React, { useState, useEffect, useRef } from 'react'
import { viewOnlyLock } from '../hooks/useViewOnly'
import ReactMarkdown from 'react-markdown'
import apiService from '../services/api'
import { useFormErrors, FormField, required, type FormSchema } from '../forms'
import './ModulePage.css'
import { AIChatSession, AIChatMessage } from '../types'
import { useTranslation } from 'react-i18next'
import { useMasterData } from '../context/MasterDataContext'
import { useAutoRefresh } from '../hooks/useAutoRefresh'

import { userMessage } from '../utils/userMessage'
import { appLocale } from '../utils/appLocale'
import { ConfirmDeleteSheet } from '../components/mobile/RowActions'
// Render AI markdown responses nicely
const AIMessage: React.FC<{ content: string; confidence?: number; sources?: string[] }> = ({ content, confidence, sources }) => {
  const { t } = useTranslation()
  return (
  <div className="si-369fec94">
    <div className="si-e2f1257e">
      <div className="ai-markdown">
        <ReactMarkdown
          components={{
            h1: ({children}) => <h3 className="si-329e8220">{children}</h3>,
            h2: ({children}) => <h4 className="si-d14e8fe4">{children}</h4>,
            h3: ({children}) => <h4 className="si-62111cf1">{children}</h4>,
            p: ({children}) => <p className="si-1141db05">{children}</p>,
            ul: ({children}) => <ul className="si-7bc306de">{children}</ul>,
            ol: ({children}) => <ol className="si-7bc306de">{children}</ol>,
            li: ({children}) => <li className="si-e57614ee">{children}</li>,
            strong: ({children}) => <strong className="si-6fe4f96c">{children}</strong>,
            code: ({children}) => <code className="si-374f06e8">{children}</code>,
            blockquote: ({children}) => <blockquote className="si-e3440d78">{children}</blockquote>,
          }}
        >{content}</ReactMarkdown>
      </div>
      {(confidence !== undefined || (sources && sources.length > 0)) && (
        <div className="si-5beacd67">
          {confidence !== undefined && (
            <span className="si-a820b7cc">
              <span style={{ width: 6, height: 6, borderRadius: '50%',
                background: confidence >= 80 ? '#22c55e' : confidence >= 60 ? '#f59e0b' : '#ef4444', display: 'inline-block' }} />
              {t('aiCopilot.ui.conf', { n: confidence })}
            </span>
          )}
          {sources && sources.length > 0 && (
            <span className="si-dd67611c">📚 {sources.join(' · ')}</span>
          )}
        </div>
      )}
    </div>
  </div>
  )
}

const AICopilot: React.FC = () => {
  const { t } = useTranslation()
  const { speciesLabel } = useMasterData()

  const [sessions, setSessions] = useState<AIChatSession[]>([])
  const [selectedSession, setSelectedSession] = useState<AIChatSession | null>(null)
  const [messages, setMessages] = useState<AIChatMessage[]>([])
  const [loading, setLoading] = useState(false)
  const [messageInput, setMessageInput] = useState('')
  const [sending, setSending] = useState(false)
  const [tab, setTab] = useState<'chat' | 'drugs' | 'symptoms' | 'scan'>('chat')
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [deletingSession, setDeletingSession] = useState<AIChatSession | null>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)

  // Drug interaction state
  const [drugInput, setDrugInput] = useState('')
  const [drugResults, setDrugResults] = useState<any>(null)

  // Symptom analysis state
  const [symptomInput, setSymptomInput] = useState('')
  const [speciesInput, setSpeciesInput] = useState('')
  const [symptomResults, setSymptomResults] = useState<any>(null)

  // Scan analysis state
  const [scanFile, setScanFile] = useState<File | null>(null)
  const [scanPreview, setScanPreview] = useState<string>('')
  const [scanSpecies, setScanSpecies] = useState('')
  const [scanType, setScanType] = useState('')
  const [scanBodyPart, setScanBodyPart] = useState('')
  const [scanNotes, setScanNotes] = useState('')
  const [scanResults, setScanResults] = useState<any>(null)
  const [scanAnalyzing, setScanAnalyzing] = useState(false)
  const scanFileRef = useRef<HTMLInputElement>(null)
  const drugSchema: FormSchema = { drugs: { label: t('aiCopilot.drug.label'), rules: [required(t('aiCopilot.drug.label'))] } }
  const drugForm = useFormErrors(drugSchema, { drugs: drugInput })
  const symptomSchema: FormSchema = { symptoms: { label: 'Symptoms', rules: [required('Symptoms')] } }
  const symptomForm = useFormErrors(symptomSchema, { symptoms: symptomInput })
  const scanSchema: FormSchema = { scan: { label: t('aiCopilot.scan.imageLabel'), rules: [required(t('aiCopilot.scan.imageLabel'))] } }
  const scanForm = useFormErrors(scanSchema, { scan: scanFile ? scanFile.name : '' })

  useEffect(() => { fetchSessions() }, [])
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  const fetchSessions = async () => {
    try {
      const res = await apiService.listChatSessions()
      setSessions(res.data?.items || [])
    } catch (e: any) { setSessions([]); setError(userMessage(e, 'common.failedToLoad')) }
  }
  useAutoRefresh('ai-copilot', fetchSessions)

  const selectSession = async (session: AIChatSession) => {
    setSelectedSession(session)
    setLoading(true)
    setError('')
    try {
      // Reopen a past chat: the saved chat itself (title, animal, farm) and its messages. If the chat is no longer there the server says why.
      const [sessionRes, msgRes] = await Promise.all([apiService.getChatSession(session.id), apiService.listChatMessages(session.id)])
      if (sessionRes?.data) setSelectedSession(prev => (prev && prev.id === session.id ? { ...prev, ...sessionRes.data } : prev))
      setMessages(msgRes.data || [])
    } catch (err: any) {
      setMessages([])
      setError(userMessage(err, 'recordActions.chat.openFailed'))
    }
    setLoading(false)
  }

  const createSession = async (contextType: string = 'general') => {
    try {
      const res = await apiService.createChatSession({ title: `Chat ${new Date().toLocaleDateString(appLocale())}`, contextType })
      const newSession = res.data
      setSessions(prev => [newSession, ...prev])
      selectSession(newSession)
    } catch (e: any) { setError(userMessage(e)) }
  }

  const sendMessage = async () => {
    if (!messageInput.trim() || !selectedSession || sending) return
    const content = messageInput.trim()
    setMessageInput('')
    setSending(true)

    // Optimistic user message
    const tempMsg: AIChatMessage = { id: 'temp', sessionId: selectedSession.id, role: 'user', content, createdAt: new Date().toISOString() }
    setMessages(prev => [...prev, tempMsg])

    try {
      const res = await apiService.sendChatMessage(selectedSession.id, content)
      const { userMessage, aiMessage } = res.data
      setMessages(prev => [...prev.filter(m => m.id !== 'temp'), userMessage, aiMessage])
    } catch (e: any) {
      setError(t('aiCopilot.errors.sendFailed'))
      setMessages(prev => prev.filter(m => m.id !== 'temp'))
    }
    setSending(false)
  }

  const checkDrugs = async () => {
    if (!drugForm.validate()) return
    setLoading(true)
    try {
      const drugs = drugInput.split(',').map(d => d.trim()).filter(Boolean)
      const res = await apiService.checkDrugInteractions(drugs)
      setDrugResults(res.data)
    } catch (e: any) { setError(userMessage(e)) }
    setLoading(false)
  }

  const analyzeSymptoms = async () => {
    if (!symptomForm.validate()) return
    setLoading(true)
    try {
      const symptoms = symptomInput.split(',').map(s => s.trim()).filter(Boolean)
      const res = await apiService.analyzeSymptoms(symptoms, speciesInput || undefined)
      setSymptomResults(res.data)
    } catch (e: any) { setError(userMessage(e)) }
    setLoading(false)
  }

  const handleScanFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      setScanFile(file)
      setScanResults(null)
      const reader = new FileReader()
      reader.onload = () => setScanPreview(reader.result as string)
      reader.readAsDataURL(file)
    }
  }

  const analyzeScan = async () => {
    if (!scanForm.validate() || !scanFile) return
    setScanAnalyzing(true)
    setError('')
    setScanResults(null)
    try {
      const res = await apiService.analyzeScan(scanFile, {
        species: scanSpecies || undefined,
        scanType: scanType || undefined,
        bodyPart: scanBodyPart || undefined,
        notes: scanNotes || undefined,
      })
      setScanResults(res.data)
    } catch (e: any) {
      setError(userMessage(e))
    }
    setScanAnalyzing(false)
  }

  // Asked first (ConfirmDeleteSheet); a failure is shown inside that sheet in the server's own words.
  const deleteSession = async (id: string) => {
    await apiService.deleteChatSession(id)
    setSessions(prev => prev.filter(s => s.id !== id))
    if (selectedSession?.id === id) { setSelectedSession(null); setMessages([]) }
    setSuccessMsg(t('aiCopilot.errors.deleted'))
  }

  const SUGGESTED_PROMPTS = [
    t('aiCopilot.suggestedPrompts.respiratory'),
    t('aiCopilot.suggestedPrompts.drugCheck'),
    t('aiCopilot.suggestedPrompts.vaccination'),
    t('aiCopilot.suggestedPrompts.mastitis'),
    t('aiCopilot.suggestedPrompts.nutrition'),
    t('aiCopilot.suggestedPrompts.emergency'),
  ]

  return (
    <div className="module-page">
      <div className="module-header">
        <div>
          <h1>{t('aiCopilot.pageTitle')}</h1>
          <p className="si-f80b783e">{t('aiCopilot.subtitle')}</p>
        </div>
      </div>

      {error && <div className="module-alert error si-7e63ec4f">{error} <button onClick={() => setError('')}>✕</button></div>}
      {successMsg && <div className="module-alert success si-7e63ec4f">{successMsg} <button onClick={() => setSuccessMsg('')}>✕</button></div>}

      <div className="module-tabs">
        {(['chat', 'drugs', 'symptoms', 'scan'] as const).map(tb => (
          <button key={tb} className={`module-tab ${tab === tb ? 'active' : ''}`} onClick={() => setTab(tb)}>
            {tb === 'chat' ? t('aiCopilot.tabs.chat') : tb === 'drugs' ? t('aiCopilot.tabs.drugInteractions') : tb === 'symptoms' ? t('aiCopilot.tabs.symptomAnalysis') : t('aiCopilot.tabs.scan')}
          </button>
        ))}
      </div>

      {tab === 'chat' && (
        <div className="si-feb53fea">
          {/* Session sidebar */}
          <div className="si-7dd051b0">
            <button className="module-btn primary si-075e78b2" onClick={() => createSession()} {...viewOnlyLock()}>{t('aiCopilot.ui.newChat')}</button>
            {sessions.map(s => (
              <div key={s.id} onClick={() => selectSession(s)}
                style={{ padding: '12px 14px', borderRadius: 8, marginBottom: 8, cursor: 'pointer',
                  background: selectedSession?.id === s.id ? 'linear-gradient(135deg, #667eea20, #764ba220)' : '#f8f9fa',
                  border: selectedSession?.id === s.id ? '1px solid #667eea40' : '1px solid transparent' }}>
                <div className="si-660018c2">{s.title}</div>
                <div className="si-a3f3564c">{t('aiCopilot.ui.msgs', { n: s.messageCount || 0, type: s.contextType })}</div>
                <button onClick={(e) => { e.stopPropagation(); setDeletingSession(s) }}
                  className="si-4a100ba9">{t('common.delete')}</button>
              </div>
            ))}
            {sessions.length === 0 && <p className="si-5d9e9bea">{t('aiCopilot.chat.emptySessions')}</p>}
          </div>

          {/* Chat area */}
          <div className="si-861b23e3">
            {selectedSession ? (
              <>
                <div className="si-5b00ce26">
                  {selectedSession.title}
                  {selectedSession.animalName && <span className="si-1a7093be">· {selectedSession.animalName}</span>}
                </div>
                <div className="si-63f5b6f7">
                  {messages.map((msg, i) => (
                    <div key={msg.id || i} style={{ display: 'flex', justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: 20, gap: 10, alignItems: 'flex-end' }}>
                      {msg.role === 'assistant' && (
                        <div className="si-804c4002">🤖</div>
                      )}
                      {msg.role === 'user' ? (
                        <div className="si-a386258c">
                          {msg.content}
                        </div>
                      ) : (
                        <AIMessage content={msg.content} confidence={msg.confidence} sources={msg.sources} />
                      )}
                    </div>
                  ))}
                  {sending && (
                    <div className="si-3c8bc4bc">
                      <div className="si-868cfc63">🤖</div>
                      <div className="si-eced51bd">
                        <div className="si-d0f954ea">
                          {[0,1,2].map(d => (
                            <div key={d} style={{ width: 8, height: 8, borderRadius: '50%', background: '#667eea',
                              animation: 'pulse 1.2s ease-in-out infinite', animationDelay: `${d * 0.2}s`, opacity: 0.7 }} />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  {messages.length === 0 && (
                    <div className="si-86638a30">
                      <div className="si-aea35a6f">🐾</div>
                      <h3 className="si-5f7c0d93">{t('aiCopilot.chat.greeting')}</h3>
                      <p className="si-257b9adb">{t('aiCopilot.chat.placeholder')}</p>
                      <div className="si-27a43432">
                        {SUGGESTED_PROMPTS.map(p => (
                          <button key={p} onClick={() => { setMessageInput(p) }}
                            className="si-ab519a6b">
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
                <div className="si-136c7bca">
                  <input value={messageInput} onChange={e => setMessageInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendMessage()}
                    placeholder={t('aiCopilot.chat.inputPlaceholder')} disabled={sending}
                    style={{ flex: 1, padding: '12px 18px', borderRadius: 24, border: '1px solid #ddd', fontSize: 14, outline: 'none',
                      background: sending ? '#f9f9f9' : 'white' }} />
                  <button className="module-btn primary" onClick={sendMessage} disabled={sending || !messageInput.trim()}
                    style={{ borderRadius: 24, padding: '12px 24px', opacity: (sending || !messageInput.trim()) ? 0.6 : 1 }} {...viewOnlyLock()}>
                    {sending ? t('common.loading') : t('aiCopilot.chat.send')}
                  </button>
                </div>
              </>
            ) : (
              <div className="si-cd9c3d15">
                <div className="si-4b6b7fbc">
                  <div className="si-86e06f73">🤖</div>
                  <h2 className="si-5f7c0d93">{t('aiCopilot.chat.emptyTitle')}</h2>
                  <p>{t('aiCopilot.chat.emptySubtitle')}</p>
                  <button className="module-btn primary si-b0aee75b" onClick={() => createSession()} {...viewOnlyLock()}>{t('aiCopilot.chat.startNew')}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'drugs' && (
        <div className="module-card si-b4c2d096">
          <h3>{t('aiCopilot.drug.title')}</h3>
          <p className="si-63eaea98">{t('aiCopilot.drug.description')}</p>
          <FormField form={drugForm} name="drugs" label={t('aiCopilot.drug.label')} required>
            {p => (
              <div className="si-ec031879">
                <input {...p} value={drugInput} onChange={e => setDrugInput(e.target.value)} placeholder={t('aiCopilot.drug.placeholder')}
                  className="si-8edee620" />
                <button className="module-btn primary" onClick={checkDrugs} disabled={loading}>{t('aiCopilot.drug.checkBtn')}</button>
              </div>
            )}
          </FormField>
          {drugResults && (
            <div>
              <div style={{ padding: 16, borderRadius: 8, background: drugResults.hasInteractions ? '#fef2f2' : '#f0fdf4', marginBottom: 16, border: `1px solid ${drugResults.hasInteractions ? '#fecaca' : '#bbf7d0'}` }}>
                <strong>{drugResults.hasInteractions ? t('aiCopilot.drug.found') : t('aiCopilot.drug.none')}</strong>
                <p className="si-f80b783e">{t('aiCopilot.drug.checked')} {drugResults.drugs?.join(', ')}</p>
                {drugResults.provider && <p className="si-fcdf5498">{t('aiCopilot.poweredBy')} {drugResults.provider}</p>}
              </div>
              {/* AI full analysis (Groq/GPT response) */}
              {drugResults.aiAnalysis && (
                <div className="si-75f342dc">
                  <div className="ai-markdown si-585a6eec">
                    <ReactMarkdown
                      components={{
                        h3: ({children}) => <h4 className="si-a831306b">{children}</h4>,
                        p: ({children}) => <p className="si-24d15068">{children}</p>,
                        ul: ({children}) => <ul className="si-aaa14e67">{children}</ul>,
                        li: ({children}) => <li className="si-423b515a">{children}</li>,
                        strong: ({children}) => <strong className="si-f3347717">{children}</strong>,
                      }}
                    >{drugResults.aiAnalysis}</ReactMarkdown>
                  </div>
                </div>
              )}
              {/* Local fallback interaction cards */}
              {drugResults.interactions?.map((interaction: any, i: number) => (
                <div key={i} className="si-2b863e5d">
                  <div className="si-b01feffa">
                    <strong>{interaction.drug1}</strong><span>↔</span><strong>{interaction.drug2}</strong>
                    <span style={{ padding: '2px 8px', borderRadius: 12, fontSize: 12, fontWeight: 600,
                      background: interaction.severity === 'high' ? '#fecaca' : '#fef08a',
                      color: interaction.severity === 'high' ? '#dc2626' : '#ca8a04' }}>{interaction.severity}</span>
                  </div>
                  <p className="si-cba7cf8e">{interaction.note}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'symptoms' && (
        <div className="module-card si-b4c2d096">
          <h3>{t('aiCopilot.symptom.title')}</h3>
          <p className="si-63eaea98">{t('aiCopilot.symptom.description')}</p>
          <FormField form={symptomForm} name="symptoms" label={t('aiCopilot.symptom.label')} required>
            {p => (
          <div className="si-3631aec4">
            <input {...p} value={symptomInput} onChange={e => setSymptomInput(e.target.value)} placeholder={t('aiCopilot.symptom.placeholder')}
              className="si-8edee620" />
            <input value={speciesInput} onChange={e => setSpeciesInput(e.target.value)} placeholder={t('aiCopilot.symptom.speciesPlaceholder')}
              className="si-c098521a" />
            <button className="module-btn primary" onClick={analyzeSymptoms} disabled={loading}>{t('aiCopilot.symptom.analyzeBtn')}</button>
          </div>
            )}
          </FormField>
          {symptomResults && (
            <div>
              <div style={{ padding: '14px 18px', borderRadius: 10, marginBottom: 16, border: '1px solid #e2e8f0',
                background: symptomResults.overallUrgency === 'high' || symptomResults.overallUrgency === 'emergency'
                  ? '#fef2f2' : symptomResults.overallUrgency === 'moderate' ? '#fffbeb' : '#f0fdf4',
                display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                <div>
                  <span className="si-3ac604f5">{t('aiCopilot.symptom.urgency').replace(':', '')}</span>
                  <div style={{ fontWeight: 700, fontSize: 16, marginTop: 2,
                    color: symptomResults.overallUrgency === 'high' || symptomResults.overallUrgency === 'emergency' ? '#dc2626'
                      : symptomResults.overallUrgency === 'moderate' ? '#d97706' : '#16a34a' }}>
                    {t(`aiCopilot.levels.${symptomResults.overallUrgency}`, { defaultValue: String(symptomResults.overallUrgency ?? '') })}
                  </div>
                </div>
                <div className="si-486971fb" />
                <div>
                  <span className="si-3ac604f5">{t('aiCopilot.symptom.species').replace(':', '')}</span>
                  <div className="si-6061c14d">{speciesLabel(symptomResults.species, t)}</div>
                </div>
                {symptomResults.provider && (
                  <div className="si-764828b3">{t('aiCopilot.poweredBy')} {symptomResults.provider}</div>
                )}
              </div>

              {/* AI full analysis */}
              {symptomResults.aiAnalysis && (
                <div className="si-75f342dc">
                  <div className="ai-markdown si-585a6eec">
                    <ReactMarkdown
                      components={{
                        h3: ({children}) => <h4 className="si-a831306b">{children}</h4>,
                        p: ({children}) => <p className="si-24d15068">{children}</p>,
                        ul: ({children}) => <ul className="si-aaa14e67">{children}</ul>,
                        ol: ({children}) => <ol className="si-aaa14e67">{children}</ol>,
                        li: ({children}) => <li className="si-423b515a">{children}</li>,
                        strong: ({children}) => <strong className="si-f3347717">{children}</strong>,
                      }}
                    >{symptomResults.aiAnalysis}</ReactMarkdown>
                  </div>
                </div>
              )}
              {/* Local fallback finding cards */}
              {symptomResults.findings?.map((finding: any, i: number) => (
                <div key={i} className="si-96de6f15">
                  <div className="si-6c37c242">{finding.symptom}</div>
                  <p className="si-ed231772">{finding.response}</p>
                  <div className="si-a3f3564c">{t('aiCopilot.symptom.confidence')} {finding.confidence}% · {t('aiCopilot.symptom.sources')} {finding.sources?.join(', ')}</div>
                </div>
              ))}
              <div className="si-deb696b4">
                ⚠️ {symptomResults.disclaimer}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══ SCAN ANALYSIS TAB ═══════════════════════════════ */}
      {tab === 'scan' && (
        <div className="module-card si-b4c2d096">
          <h3>{t('aiCopilot.scan.title')}</h3>
          <p className="si-63eaea98">{t('aiCopilot.scan.description')}</p>

          {/* Upload area */}
          <div className="si-33938b8e">
            <FormField form={scanForm} name="scan" groupClass="si-eea342ba" label={t('aiCopilot.scan.imageLabel')} required>
            {({ id, 'aria-invalid': ai, 'aria-describedby': ad }) => (
            <div id={id} tabIndex={-1} aria-invalid={ai} aria-describedby={ad}>
              <input ref={scanFileRef} type="file" accept="image/*" onChange={handleScanFileChange} className="si-d6a2f871" />
              <div onClick={() => scanFileRef.current?.click()}
                style={{
                  border: '2px dashed #cbd5e1', borderRadius: 12, padding: scanPreview ? 0 : '40px 20px',
                  textAlign: 'center', cursor: 'pointer', background: '#fafbfc', minHeight: 200,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                  transition: 'border-color 0.2s',
                }}
                onMouseEnter={e => (e.currentTarget.style.borderColor = '#667eea')}
                onMouseLeave={e => (e.currentTarget.style.borderColor = '#cbd5e1')}
              >
                {scanPreview ? (
                  <img src={scanPreview} alt={t('aiCopilot.scan.preview')} className="si-f62c643d" />
                ) : (
                  <div>
                    <div className="si-fc4388e2">🩻</div>
                    <div className="si-a71f4610">{t('aiCopilot.scan.clickUpload')}</div>
                    <div className="si-b95e40ca">{t('aiCopilot.scan.kinds')}</div>
                    <div className="si-3277a787">{t('aiCopilot.scan.formats')}</div>
                  </div>
                )}
              </div>
              {scanFile && (
                <div className="si-83190d3b">
                  <span>📎 {scanFile.name} ({(scanFile.size / 1024 / 1024).toFixed(1)} MB)</span>
                  <button className="si-25a60d6b"
                    onClick={() => { setScanFile(null); setScanPreview(''); setScanResults(null) }}>{t('aiCopilot.scan.remove')}</button>
                </div>
              )}
            </div>
            )}
            </FormField>

            {/* Context inputs */}
            <div className="si-f989dc4f">
              <div>
                <label className="si-2561596d">{t('aiCopilot.scan.species')}</label>
                <select value={scanSpecies} onChange={e => setScanSpecies(e.target.value)}
                  className="si-4bf99b94">
                  <option value="">{t('aiCopilot.scan.selectSpecies')}</option>
                  {['dog', 'cat', 'horse', 'cattle', 'sheep', 'goat', 'pig', 'poultry', 'rabbit', 'other'].map(sp => <option key={sp} value={sp}>{speciesLabel(sp, t)}</option>)}
                </select>
              </div>
              <div>
                <label className="si-2561596d">{t('aiCopilot.scan.scanType')}</label>
                <select value={scanType} onChange={e => setScanType(e.target.value)}
                  className="si-4bf99b94">
                  <option value="">{t('aiCopilot.scan.selectType')}</option>
                  {['x-ray', 'mri', 'ct-scan', 'ultrasound', 'clinical-photo', 'dermoscopy', 'endoscopy', 'other'].map(st => <option key={st} value={st}>{t(`aiCopilot.scan.types.${st}`)}</option>)}
                </select>
              </div>
              <div>
                <label className="si-2561596d">{t('aiCopilot.scan.bodyPart')}</label>
                <input value={scanBodyPart} onChange={e => setScanBodyPart(e.target.value)} placeholder={t('aiCopilot.scan.bodyPartPh')}
                  className="si-4bf99b94" />
              </div>
              <div>
                <label className="si-2561596d">{t('aiCopilot.scan.notes')}</label>
                <textarea value={scanNotes} onChange={e => setScanNotes(e.target.value)} placeholder={t('aiCopilot.scan.notesPh')}
                  rows={3} className="si-06c176a5" />
              </div>
              <button className="module-btn primary si-0a4ef46c" onClick={analyzeScan} disabled={scanAnalyzing}
               >
                {scanAnalyzing ? `🔄 ${t('aiCopilot.scan.analyzing')}` : `🩻 ${t('aiCopilot.scan.analyze')}`}
              </button>
            </div>
          </div>

          {/* Results */}
          {scanResults && (
            <div className="si-b4c2d096">
              {scanResults.success ? (
                <>
                  {/* Triage banner */}
                  <div style={{
                    padding: '16px 20px', borderRadius: 12, marginBottom: 16,
                    border: '1px solid',
                    ...(scanResults.triageLevel === 'critical' ? { background: '#fef2f2', borderColor: '#fca5a5', color: '#991b1b' }
                      : scanResults.triageLevel === 'urgent' ? { background: '#fff7ed', borderColor: '#fdba74', color: '#9a3412' }
                      : scanResults.triageLevel === 'moderate' ? { background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }
                      : { background: '#f0fdf4', borderColor: '#86efac', color: '#166534' }),
                    display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap'
                  }}>
                    <div className="si-42fc55d5">
                      {scanResults.triageLevel === 'critical' ? '🚨' : scanResults.triageLevel === 'urgent' ? '⚠️' : scanResults.triageLevel === 'moderate' ? '📋' : '✅'}
                    </div>
                    <div>
                      <div className="si-cbda629b">{t('aiCopilot.scan.triageLevel')}</div>
                      <div className="si-1ce6f017">{t(`aiCopilot.levels.${scanResults.triageLevel}`, { defaultValue: String(scanResults.triageLevel ?? '') })}</div>
                    </div>
                    {scanResults.provider && (
                      <div className="si-b660b53b">{t('aiCopilot.poweredBy')} {scanResults.provider}</div>
                    )}
                  </div>

                  {/* Full AI analysis */}
                  <div className="si-534f6c73">
                    <div className="ai-markdown si-4bcdb937">
                      <ReactMarkdown
                        components={{
                          h2: ({children}) => <h3 className="si-0abf51ad">{children}</h3>,
                          h3: ({children}) => <h4 className="si-f3cf4650">{children}</h4>,
                          p: ({children}) => <p className="si-1141db05">{children}</p>,
                          ul: ({children}) => <ul className="si-7bc306de">{children}</ul>,
                          ol: ({children}) => <ol className="si-7bc306de">{children}</ol>,
                          li: ({children}) => <li className="si-e57614ee">{children}</li>,
                          strong: ({children}) => <strong className="si-319fe0be">{children}</strong>,
                        }}
                      >{scanResults.analysis}</ReactMarkdown>
                    </div>
                  </div>

                  {/* Disclaimer */}
                  <div className="si-0c9eaa3b">
                    ⚠️ {scanResults.disclaimer}
                  </div>
                </>
              ) : (
                <div className="si-2800aa40">
                  ❌ {scanResults.error}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmDeleteSheet
        open={!!deletingSession}
        name={deletingSession?.title || ''}
        what={t('recordActions.chat.chatWhat')}
        onConfirm={() => deleteSession(deletingSession!.id)}
        onClose={() => setDeletingSession(null)}
      />
    </div>
  )
}

export default AICopilot
