import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../context/AuthContext'
import apiService from '../../services/api'
import { userMessage } from '../../utils/userMessage'

interface Access {
  vets: string[]; clinics: { id: string; name: string }[]; records: string[]; networks: string[]
  farm: string | null; consents: number; canStop: boolean
}

/** "Who can see my animal" on the animal's own page, for the people the animal belongs to (VPR-030). */
export default function WhoCanSee({ animalId, navigate }: { animalId: string; navigate: (path: string) => void }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [data, setData] = useState<Access | null>(null)
  const [message, setMessage] = useState('')
  if (user?.role !== 'pet_owner' && user?.role !== 'farmer') return null

  async function load() {
    setMessage('')
    try {
      const res: any = await apiService.getAnimalAccess(animalId)
      setData(res.data)
    } catch (err) { setMessage(userMessage(err, 'animals.whoCanSee.failed')) }
  }

  async function stop(hospitalId: string) {
    try {
      await apiService.stopClinicAccess(animalId, hospitalId)
      await load()
    } catch (err) { setMessage(userMessage(err, 'animals.whoCanSee.failed')) }
  }

  const line = (label: string, names: string[]) => names.length > 0 && <p><strong>{label}</strong> {names.join(', ')}</p>

  return (
    <div className="card">
      <button type="button" className="btn btn-secondary" onClick={data ? () => setData(null) : load} aria-expanded={!!data}>
        {t('animals.whoCanSee.title')}
      </button>
      {message && <p role="alert">{message}</p>}
      {data && (
        <>
          <p>{t('animals.whoCanSee.you')}</p>
          {data.farm && <p><strong>{t('animals.whoCanSee.farm')}</strong> {data.farm}</p>}
          {line(t('animals.whoCanSee.vets'), data.vets)}
          {data.clinics.map(c => (
            <p key={c.id}>
              <strong>{t('animals.whoCanSee.clinic')}</strong> {c.name}{' '}
              {data.canStop && <button type="button" className="btn-small" onClick={() => stop(c.id)}>{t('animals.whoCanSee.stop')}</button>}
            </p>
          ))}
          {line(t('animals.whoCanSee.networks'), data.networks)}
          {data.consents > 0 && <p>{t('animals.whoCanSee.consents', { count: data.consents })}</p>}
          {line(t('animals.whoCanSee.records'), data.records)}
          <button type="button" className="btn-small" onClick={() => navigate('/patient-consent')}>{t('nav.dataConsent')}</button>{' '}
          <button type="button" className="btn-small" onClick={() => navigate('/network-memberships')}>{t('nav.networkMemberships')}</button>
        </>
      )}
    </div>
  )
}
