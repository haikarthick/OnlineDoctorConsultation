import { useTranslation } from 'react-i18next';
import { usePWA } from '../hooks/usePWA';
import './PWAPrompt.css';

export function PWAPrompt() {
  const { t } = useTranslation();
  const { canInstall, updateAvailable, install, applyUpdate, dismissUpdate } = usePWA();

  if (updateAvailable) {
    return (
      <div className="pwa-banner pwa-update-banner">
        <div className="pwa-banner-content">
          <span className="pwa-banner-icon">🔄</span>
          <div className="pwa-banner-text">
            <strong>{t('pwa.updateTitle')}</strong>
            <span>{t('pwa.updateText')}</span>
          </div>
        </div>
        <div className="pwa-banner-actions">
          <button className="pwa-btn pwa-btn-secondary" onClick={dismissUpdate}>{t('pwa.later')}</button>
          <button className="pwa-btn pwa-btn-primary" onClick={applyUpdate}>{t('pwa.updateNow')}</button>
        </div>
      </div>
    );
  }

  if (canInstall) {
    return (
      <div className="pwa-banner pwa-install-banner">
        <div className="pwa-banner-content">
          <span className="pwa-banner-icon">📲</span>
          <div className="pwa-banner-text">
            <strong>{t('pwa.installTitle')}</strong>
            <span>{t('pwa.installText')}</span>
          </div>
        </div>
        <div className="pwa-banner-actions">
          <button className="pwa-btn pwa-btn-primary" onClick={install}>{t('pwa.install')}</button>
        </div>
      </div>
    );
  }

  return null;
}
