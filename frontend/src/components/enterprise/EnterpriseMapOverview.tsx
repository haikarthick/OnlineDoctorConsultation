import React from 'react'
import { useTranslation } from 'react-i18next'
import MapView from '../MapView'
import { Enterprise } from '../../types'
import { typeIcon } from './enterpriseShared'

// ─── Enterprise locations map overview (toggled from the page header) ───
export const EnterpriseMapOverview: React.FC<{
  enterprises: Enterprise[]
  selectedEnterprise: Enterprise | null
}> = ({ enterprises, selectedEnterprise }) => {
  const { t } = useTranslation()
  const withCoords = enterprises.filter(e => e.gpsLatitude && e.gpsLongitude)

  return (
    <div className="si-a87c8813">
      <div className="si-5214c8b8">
        <h3 className="si-44087c4b">{t('enterpriseManagement.map.title')}</h3>
        <p className="si-29492778">
          {t('enterpriseManagement.map.count', { have: withCoords.length, total: enterprises.length })}
        </p>
      </div>
      <MapView
        height={400}
        markers={withCoords.map(ent => ({
          id: ent.id,
          lat: +(ent.gpsLatitude || 0),
          lng: +(ent.gpsLongitude || 0),
          color: selectedEnterprise?.id === ent.id ? '#3b82f6' : '#22c55e',
          pulse: selectedEnterprise?.id === ent.id,
          popup: (
            <div>
              <strong>{typeIcon(ent.enterpriseType)} {ent.name}</strong><br />
              <span className="si-756a9f21">{t(`enterpriseManagement.types.${ent.enterpriseType}`, { defaultValue: ent.enterpriseType })}</span><br />
              {ent.city && <span className="si-756a9f21">{ent.city}{ent.state ? `, ${ent.state}` : ''}</span>}
              <div className="si-692258ce">
                👥 {ent.memberCount || 0} {t('enterpriseManagement.members')} · 🐾 {ent.animalCount || 0} {t('enterpriseManagement.animals')}
              </div>
            </div>
          ),
        }))}
        fitToData={withCoords.length > 0}
      />
    </div>
  )
}
