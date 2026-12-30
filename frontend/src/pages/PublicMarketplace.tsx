import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import { useAuth } from '../context/AuthContext'
import { MarketplaceListing } from '../types'
import { useMasterData } from '../context/MasterDataContext'
import { WayToVetLogo } from '../components/WayToVetLogo'
import { useNearMe } from '../hooks/useNearMe'
import { resolveSearchAliases } from '../utils/searchAliases'
import { NearMeBar } from '../components/marketplace/NearMeBar'
import { ListingsMap } from '../components/marketplace/ListingsMap'
import { PublicListingCard } from '../components/marketplace/PublicListingCard'
import { MarketplaceFilterSheet, SHEET_FILTER_KEYS } from '../components/marketplace/MarketplaceFilterSheet'
import { PublicListingDetail } from '../components/marketplace/PublicListingDetail'
import { CATEGORY_ICONS } from '../components/marketplace/publicListingShared'
import './Marketplace.css'
import './PublicMarketplace.css'

const PublicMarketplace: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()
  const { classTermsForSpecies, marketplaceCategories, resolveLabel, marketplaceEligibleSpecies, speciesLabel, breedsForSpecies, breedLabel } = useMasterData()
  const [sheetOpen, setSheetOpen] = useState(false)
  const nearMe = useNearMe()
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list')
  const SPECIES_LIST = marketplaceEligibleSpecies
  const CATEGORY_KEYS: Array<{ value: string; label: string }> = [
    { value: '', label: t('marketplace.categories.all') },
    ...marketplaceCategories.map(c => ({ value: c.code, label: resolveLabel(c, t) })),
  ]

  const [listings, setListings] = useState<MarketplaceListing[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<any>(null)
  const [selectedListing, setSelectedListing] = useState<MarketplaceListing | null>(null)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [sortBy, setSortBy] = useState('')
  const [page, setPage] = useState(0)
  const [browsePanel, setBrowsePanel] = useState<'' | 'species' | 'categories'>('')
  const [searchInput, setSearchInput] = useState('')
  const PAGE_SIZE = 24

  const listingsRef = React.useRef<HTMLDivElement>(null)

  const scrollToListings = () => {
    listingsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleStatClick = (type: 'listings' | 'species' | 'categories' | 'sellers') => {
    setPage(0)
    setSelectedListing(null)
    if (type === 'listings') {
      setFilters({}); setSearchInput(''); setSortBy(''); setBrowsePanel('')
    } else if (type === 'species') {
      setBrowsePanel(p => p === 'species' ? '' : 'species')
    } else if (type === 'categories') {
      setBrowsePanel(p => p === 'categories' ? '' : 'categories')
    } else if (type === 'sellers') {
      setFilters({}); setSearchInput(''); setSortBy('newest'); setBrowsePanel('')
    }
    setTimeout(scrollToListings, 100)
  }

  // Debounce free-text search so we don't fire a request per keystroke
  const applySearch = useCallback((value: string) => {
    const v = value.trim()
    setFilters(f => {
      if ((f.search || '') === v) return f
      const n = { ...f }
      if (v) n.search = v; else delete n.search
      return n
    })
    setPage(0)
  }, [])
  useEffect(() => {
    const h = setTimeout(() => applySearch(searchInput), 400)
    return () => clearTimeout(h)
  }, [searchInput, applySearch])

  const formatCurrency = (n: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n)
  }

  const aliasResolver = React.useRef<(text: string) => string[]>(() => [])
  aliasResolver.current = (text: string) => resolveSearchAliases(text, SPECIES_LIST, breedsForSpecies, sp => speciesLabel(sp, t), breedLabel)

  const fetchListings = useCallback(async () => {
    setLoading(true)
    try {
      const params: any = { ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }
      if (sortBy) params.sortBy = sortBy
      if (filters.search) { const aliases = aliasResolver.current(filters.search); if (aliases.length) params.searchAliases = aliases.join('|') }
      if (nearMe.active && nearMe.location) {
        params.userLat = nearMe.location.lat
        params.userLng = nearMe.location.lng
        params.radiusKm = nearMe.radiusKm
        if (!params.sortBy) params.sortBy = 'distance'
      }
      const res = await apiService.listPublicMarketplaceListings(params)
      setListings(res.data?.items || [])
      setTotal(res.data?.total || 0)
    } catch { setListings([]); setTotal(0) }
    setLoading(false)
  }, [filters, sortBy, page, nearMe.active, nearMe.location, nearMe.radiusKm])

  const fetchStats = useCallback(async () => {
    try {
      const res = await apiService.getPublicMarketplaceStats()
      setStats(res.data)
    } catch {}
  }, [])

  useEffect(() => { fetchStats() }, [fetchStats])
  useEffect(() => { fetchListings() }, [fetchListings])

  const viewListing = async (listing: MarketplaceListing) => {
    try {
      const res = await apiService.getPublicMarketplaceListing(listing.id)
      setSelectedListing(res.data)
    } catch { setSelectedListing(listing) }
  }

  const updateFilter = (key: string, value: string) => {
    setPage(0)
    setFilters(f => value ? { ...f, [key]: value } : (() => { const n = { ...f }; delete n[key]; return n })())
  }

  const handleLoginPrompt = () => {
    navigate('/login')
  }

  const totalPages = Math.ceil(total / PAGE_SIZE)

  return (
    <div className="pub-mp-page">
      {/* Top Nav Bar */}
      <nav className="pub-mp-topnav">
        <button className="pub-mp-topnav-back" onClick={() => navigate(-1)}>
          ← {t('common.back')}
        </button>
        <a className="pub-mp-topnav-logo" href="/"><WayToVetLogo size={22} variant="full" title={t('common.brand')} /></a>
        {isAuthenticated && (
          <button className="pub-mp-topnav-cta" onClick={() => navigate('/marketplace')}>
            {t('publicMarketplace.goToFullMarketplace')}
          </button>
        )}
      </nav>

      {/* Hero Banner */}
      <div className="pub-mp-hero">
        <div className="pub-mp-hero-content">
          <h1 className="pub-mp-hero-title">{t('publicMarketplace.heroTitle')}</h1>
          <p className="pub-mp-hero-subtitle">{t('publicMarketplace.heroSubtitle')}</p>
          {stats && (
            <div className="pub-mp-hero-stats">
              <button className="pub-mp-stat pub-mp-stat-btn" onClick={() => handleStatClick('listings')} title={t('publicMarketplace.tipAllListings')}>
                <span className="pub-mp-stat-value">{stats.active_listings || 0}</span>
                <span className="pub-mp-stat-label">{t('publicMarketplace.stats.activeListings')}</span>
              </button>
              <button className={`pub-mp-stat pub-mp-stat-btn ${browsePanel === 'species' ? 'active' : ''}`} onClick={() => handleStatClick('species')} title={t('publicMarketplace.tipSpecies')}>
                <span className="pub-mp-stat-value">{stats.species_count || 0}</span>
                <span className="pub-mp-stat-label">{t('publicMarketplace.stats.species')}</span>
              </button>
              <button className={`pub-mp-stat pub-mp-stat-btn ${browsePanel === 'categories' ? 'active' : ''}`} onClick={() => handleStatClick('categories')} title={t('publicMarketplace.tipCategories')}>
                <span className="pub-mp-stat-value">{stats.category_count || 0}</span>
                <span className="pub-mp-stat-label">{t('publicMarketplace.stats.categories')}</span>
              </button>
              <button className="pub-mp-stat pub-mp-stat-btn" onClick={() => handleStatClick('sellers')} title={t('publicMarketplace.tipSellers')}>
                <span className="pub-mp-stat-value">{stats.seller_count || 0}</span>
                <span className="pub-mp-stat-label">{t('publicMarketplace.stats.sellers')}</span>
              </button>
            </div>
          )}
          {!isAuthenticated && (
            <div className="pub-mp-hero-cta">
              <button className="pub-mp-btn-primary" onClick={() => navigate('/register')}>
                {t('publicMarketplace.registerToSell')}
              </button>
              <button className="pub-mp-btn-secondary" onClick={() => navigate('/login')}>
                {t('publicMarketplace.signInToBid')}
              </button>
            </div>
          )}
          {isAuthenticated && (
            <div className="pub-mp-hero-cta">
              <button className="pub-mp-btn-primary" onClick={() => navigate('/marketplace')}>
                {t('publicMarketplace.goToFullMarketplace')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="pub-mp-container" ref={listingsRef}>
        {/* Browse-by panel (opened from hero stat tiles) */}
        {browsePanel && (
          <div className="pub-mp-browse-panel">
            <div className="pub-mp-browse-head">
              <h3>{browsePanel === 'species' ? t('publicMarketplace.browseBySpecies') : t('publicMarketplace.browseByCategory')}</h3>
              <button className="pub-mp-browse-close" onClick={() => setBrowsePanel('')} aria-label={t('common.close')}>✕</button>
            </div>
            <div className="pub-mp-facet-grid">
              {browsePanel === 'species' ? (
                (stats?.species_facets?.length ? stats.species_facets : SPECIES_LIST.map((s: string) => ({ species: s }))).map((f: any) => (
                  <button key={f.species}
                    className={`pub-mp-facet ${filters.species === f.species ? 'active' : ''}`}
                    onClick={() => updateFilter('species', filters.species === f.species ? '' : f.species)}>
                    <span className="pub-mp-facet-name">{speciesLabel(f.species, t)}</span>
                    {f.count !== undefined && <span className="pub-mp-facet-count">{f.count}</span>}
                  </button>
                ))
              ) : (
                (stats?.category_facets?.length ? stats.category_facets : CATEGORY_KEYS.filter(c => c.value).map(c => ({ category: c.value }))).map((f: any) => {
                  const catLabel = CATEGORY_KEYS.find(c => c.value === f.category)?.label
                  return (
                    <button key={f.category}
                      className={`pub-mp-facet ${filters.category === f.category ? 'active' : ''}`}
                      onClick={() => updateFilter('category', filters.category === f.category ? '' : f.category)}>
                      <span className="pub-mp-facet-icon">{CATEGORY_ICONS[f.category] || '📦'}</span>
                      <span className="pub-mp-facet-name">{catLabel || f.category}</span>
                      {f.count !== undefined && <span className="pub-mp-facet-count">{f.count}</span>}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        )}

        <div className="mp-filter-bar">
          <input className="module-input" value={searchInput} onChange={e => setSearchInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') applySearch(searchInput) }} placeholder={t('marketplace.searchLivestock')} />
          <select className="module-input" value={filters.category || ''} onChange={e => updateFilter('category', e.target.value)}>
            {CATEGORY_KEYS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <select className="module-input" value={filters.species || ''} onChange={e => updateFilter('species', e.target.value)}>
            <option value="">{t('marketplace.livestock.allSpecies')}</option>
            {SPECIES_LIST.map(s => <option key={s} value={s}>{speciesLabel(s, t)}</option>)}
          </select>
          <button type="button" className="module-btn mp-filters-btn" onClick={() => setSheetOpen(true)}>
            ⚙️ {t('marketplace.filters.button')}{SHEET_FILTER_KEYS.filter(k => filters[k]).length > 0 ? ` (${SHEET_FILTER_KEYS.filter(k => filters[k]).length})` : ''}
          </button>
          <select className="module-input" value={sortBy} onChange={e => { setSortBy(e.target.value); setPage(0) }}>
            <option value="">{t('marketplace.sort.default')}</option>
            <option value="price_asc">{t('marketplace.sort.priceAsc')}</option>
            <option value="price_desc">{t('marketplace.sort.priceDesc')}</option>
            <option value="newest">{t('marketplace.sort.newest')}</option>
            <option value="milk_yield">{t('marketplace.sort.milkYield')}</option>
          </select>
          <button className="module-btn primary" onClick={() => applySearch(searchInput)} aria-label={t('common.search')}>🔍</button>
        </div>

        <MarketplaceFilterSheet open={sheetOpen} onClose={() => setSheetOpen(false)} filters={filters}
          setFilters={u => { setPage(0); setFilters(u) }}
          breeds={filters.species ? breedsForSpecies(filters.species) : []} breedLabel={breedLabel}
          classTerms={filters.species ? classTermsForSpecies(filters.species) : []} resolveLabel={resolveLabel}
          onClear={() => { setPage(0); setFilters(f => { const n = { ...f }; SHEET_FILTER_KEYS.forEach(k => delete n[k]); return n }) }}
          resultCount={total} t={t} />

        <NearMeBar nearMe={nearMe} t={t} />

        {/* Quick Chips */}
        <div className="mp-chip-bar">
          <button className={`mp-chip ${filters.healthCertificate === 'true' ? 'active' : ''}`} onClick={() => updateFilter('healthCertificate', filters.healthCertificate === 'true' ? '' : 'true')}>{t('marketplace.chips.healthCert')}</button>
          <button className={`mp-chip ${filters.vaccinationStatus === 'fully_vaccinated' ? 'active' : ''}`} onClick={() => updateFilter('vaccinationStatus', filters.vaccinationStatus === 'fully_vaccinated' ? '' : 'fully_vaccinated')}>{t('marketplace.chips.vaccinated')}</button>
          <button className={`mp-chip ${filters.pregnancyStatus === 'pregnant' ? 'active' : ''}`} onClick={() => updateFilter('pregnancyStatus', filters.pregnancyStatus === 'pregnant' ? '' : 'pregnant')}>{t('marketplace.chips.pregnant')}</button>
          {(Object.keys(filters).length > 0 || sortBy || searchInput) && <button className="mp-chip clear" onClick={() => { setFilters({}); setSearchInput(''); setSortBy(''); setPage(0) }}>{t('marketplace.chips.clearAll')}</button>}
        </div>

        {/* Detail View */}
        {selectedListing ? (
          <PublicListingDetail
            listing={selectedListing}
            formatCurrency={formatCurrency}
            onBack={() => setSelectedListing(null)}
            onLoginPrompt={handleLoginPrompt}
            isAuthenticated={isAuthenticated}
            t={t}
          />
        ) : (
          <>
            {/* Results count */}
            <div className="pub-mp-results-bar">
              <span className="pub-mp-results-count">
                {t('publicMarketplace.showingResults', { count: listings.length, total })}
              </span>
            </div>

            <div className="mp-view-toggle" role="tablist" aria-label={t('marketplace.view.label')}>
              <button type="button" role="tab" aria-selected={viewMode === 'list'} className={`mp-chip ${viewMode === 'list' ? 'active' : ''}`} onClick={() => setViewMode('list')}>☰ {t('marketplace.view.list')}</button>
              <button type="button" role="tab" aria-selected={viewMode === 'map'} className={`mp-chip ${viewMode === 'map' ? 'active' : ''}`} onClick={() => setViewMode('map')}>🗺️ {t('marketplace.view.map')}</button>
            </div>

            {/* Listings Grid */}
            {loading ? (
              <div className="mp-loading">{t('marketplace.loadingListings')}</div>
            ) : listings.length === 0 ? (
              <div className="mp-empty">{t('marketplace.emptyListings')}</div>
            ) : viewMode === 'map' ? (
              <ListingsMap listings={listings} formatCurrency={formatCurrency} onOpen={viewListing} userLocation={nearMe.active ? nearMe.location : null} t={t} />
            ) : (
              <div className="mp-grid">
                {listings.map(l => (
                  <PublicListingCard key={l.id} listing={l} formatCurrency={formatCurrency} onView={() => viewListing(l)} t={t} />
                ))}
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="pub-mp-pagination">
                <button className="module-btn small" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
                  {t('publicMarketplace.prev')}
                </button>
                <span className="pub-mp-page-info">
                  {t('publicMarketplace.pageOf', { current: page + 1, total: totalPages })}
                </span>
                <button className="module-btn small" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>
                  {t('publicMarketplace.next')}
                </button>
              </div>
            )}

            {/* Login CTA Banner */}
            {!isAuthenticated && listings.length > 0 && (
              <div className="pub-mp-login-banner">
                <div className="pub-mp-login-banner-content">
                  <h3>{t('publicMarketplace.ctaBanner.title')}</h3>
                  <p>{t('publicMarketplace.ctaBanner.subtitle')}</p>
                  <div className="pub-mp-login-banner-actions">
                    <button className="pub-mp-btn-primary" onClick={() => navigate('/register')}>
                      {t('publicMarketplace.ctaBanner.register')}
                    </button>
                    <button className="pub-mp-btn-secondary" onClick={() => navigate('/login')}>
                      {t('publicMarketplace.ctaBanner.signIn')}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default PublicMarketplace
