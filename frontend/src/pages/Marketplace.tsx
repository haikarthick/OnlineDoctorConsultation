import { sendWithWithdrawalConfirm } from '../utils/withdrawal'
import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import apiService from '../services/api'
import './ModulePage.css'
import './Marketplace.css'
import { useSettings } from '../context/SettingsContext'
import { useAuth } from '../context/AuthContext'
import { useSpeciesCategories } from '../hooks/useFarmProfile'
import { listingPregnancyStatus } from '../constants/breedingStatus'
import { MarketplaceListing, MarketplaceBid, MarketplaceOrder, MarketplaceStats, MarketPriceData, MarketplaceThread, MarketplaceMessage, MarketplaceSavedSearch } from '../types'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useMasterData } from '../context/MasterDataContext'
import { g } from '../components/marketplace/publicListingShared'
import { MIN_RECOMMENDED_PHOTOS, MAX_LISTING_IMAGES, MAX_IMAGE_SIZE_MB, MAX_VIDEO_SIZE_MB, MAX_VIDEO_DURATION_SECONDS, readVideoDuration, TabKey, AdminSubTab } from '../components/marketplace/marketplaceShared'
import { useNearMe } from '../hooks/useNearMe'
import { resolveSearchAliases } from '../utils/searchAliases'
import { compressImage } from '../utils/imageCompress'
import { canCompressVideo, compressVideo, VIDEO_MAX_ORIGINAL_MB } from '../utils/videoCompress'
import { ReportModal } from '../components/marketplace/ReportModal'
import { DashboardTab } from '../components/marketplace/DashboardTab'
import { BrowseTab } from '../components/marketplace/BrowseTab'
import { SellWizard } from '../components/marketplace/SellWizard'
import { MyListingsTab } from '../components/marketplace/MyListingsTab'
import { OrdersTab } from '../components/marketplace/OrdersTab'
import { MessagesTab } from '../components/marketplace/MessagesTab'
import { FavoritesTab } from '../components/marketplace/FavoritesTab'
import { SavedSearchesTab } from '../components/marketplace/SavedSearchesTab'
import { PricesTab } from '../components/marketplace/PricesTab'
import { AdminPanel } from '../components/marketplace/AdminPanel'

import { userMessage } from '../utils/userMessage'
import { rememberUpload, commitUploads } from '../utils/uploadedFiles'
// The empty sell form. A new one each call so a published listing never leaks values into the next.
const blankSellForm = (): Record<string, any> => ({
    title: '', description: '', category: 'animal', listingType: 'fixed_price', price: '', quantity: '1', unit: 'head', condition: 'new', location: '', tags: '',
    species: '', breed: '', animalAgeMonths: '', animalWeightKg: '', gender: '', lactationNumber: '', dailyMilkYield: '',
    pregnancyStatus: '', pregnancyMonth: '', vaccinationStatus: 'unknown', healthCertificate: false,
    auctionEndTime: '', reservePrice: '', contactPhone: '', latitude: '', longitude: '', state: '', district: '', pincode: '',
    images: [], videoUrl: '', linkedAnimalId: '',
    sellerType: 'individual', registrationNumber: '', welfareAttestation: false, termsAccepted: false,
    wildlifeRegistrationNo: '',
  })

const Marketplace: React.FC = () => {
  const { formatCurrency, settings } = useSettings()
  const { user } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { breedsForSpecies, breedLabel, classTermsForSpecies, findClassTerm, marketplaceCategories, marketplaceConditions, resolveLabel, marketplaceEligibleSpecies, speciesLabel } = useMasterData()
  const speciesCategories = useSpeciesCategories()
  const isAdmin = user?.role === 'admin'
  const SPECIES_LIST = marketplaceEligibleSpecies
  const CATEGORY_KEYS: Array<{ value: string; label: string }> = [
    { value: '', label: t('marketplace.categories.all') },
    ...marketplaceCategories.map(c => ({ value: c.code, label: resolveLabel(c, t) })),
  ]

  const GENDER_LABELS: Record<string, string> = { male: t('marketplace.genderLabel.male'), female: t('marketplace.genderLabel.female'), unknown: t('marketplace.genderLabel.unknown') }
  const VAX_LABELS: Record<string, string> = { fully_vaccinated: t('marketplace.vaxLabel.fullyShort'), partially_vaccinated: t('marketplace.vaxLabel.partialShort'), not_vaccinated: t('marketplace.vaxLabel.noneShort'), unknown: t('marketplace.vaxLabel.unknown') }

  const [listings, setListings] = useState<MarketplaceListing[]>([])
  const [dashboard, setDashboard] = useState<any>(null)
  const [orders, setOrders] = useState<MarketplaceOrder[]>([])
  const [myListings, setMyListings] = useState<MarketplaceListing[]>([])
  const [myLoading, setMyLoading] = useState(false)
  const [bids, setBids] = useState<MarketplaceBid[]>([])
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<TabKey>('browse')
  const [selectedListing, setSelectedListing] = useState<MarketplaceListing | null>(null)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Filters
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [sortBy, setSortBy] = useState('')

  // Multi-step sell form
  const [sellStep, setSellStep] = useState(0)
  const [sellForm, setSellForm] = useState<Record<string, any>>(blankSellForm)

  // Bid
  const [bidAmount, setBidAmount] = useState('')
  const [bidMessage, setBidMessage] = useState('')

  // Admin
  const [adminListings, setAdminListings] = useState<MarketplaceListing[]>([])
  const [adminStats, setAdminStats] = useState<MarketplaceStats | null>(null)
  const [adminFilter, setAdminFilter] = useState<string>('')
  const [adminRejectReason, setAdminRejectReason] = useState('')

  // Market prices
  const [marketPrices, setMarketPrices] = useState<MarketPriceData[]>([])

  // Order role
  const [orderRole, setOrderRole] = useState<'buyer' | 'seller'>('buyer')
  const [inquiries, setInquiries] = useState<any[]>([])
  // Payment method chosen per deal before confirming (recorded for audit only)
  const [dealPaymentMethod, setDealPaymentMethod] = useState<Record<string, string>>({})

  // ── Engagement (Phase 3): messaging, favorites, saved searches ──
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set())
  const [favorites, setFavorites] = useState<MarketplaceListing[]>([])
  const [threads, setThreads] = useState<MarketplaceThread[]>([])
  const [activeThread, setActiveThread] = useState<MarketplaceThread | null>(null)
  const [threadMessages, setThreadMessages] = useState<MarketplaceMessage[]>([])
  const [messageDraft, setMessageDraft] = useState('')
  const [unreadCount, setUnreadCount] = useState(0)
  const [savedSearches, setSavedSearches] = useState<MarketplaceSavedSearch[]>([])
  const [saveSearchName, setSaveSearchName] = useState('')
  const [showSaveSearch, setShowSaveSearch] = useState(false)

  // ── Phase 4: pagination, price suggestion ──
  const [page, setPage] = useState(0)
  const [totalListings, setTotalListings] = useState(0)
  const PAGE_SIZE = 24
  const [priceHint, setPriceHint] = useState<{ avg: number; min: number; max: number; count: number } | null>(null)
  const [geoLocating, setGeoLocating] = useState(false)

  // ── Phase 5: config (interlink/transport), reports ──
  const [mpConfig, setMpConfig] = useState<{ treasureMount: { enabled: boolean; url: string }; transport: { enabled: boolean; url: string } } | null>(null)
  const [reportModal, setReportModal] = useState<{ listingId: string; title: string; hasVideo?: boolean } | null>(null)
  const [reportReason, setReportReason] = useState('')
  const [reportDetails, setReportDetails] = useState('')
  const [adminReports, setAdminReports] = useState<any[]>([])
  const [adminReportFilter, setAdminReportFilter] = useState('open')
  const [adminReportResolution, setAdminReportResolution] = useState<Record<string, string>>({})

  // Monetization (admin)
  const [monetizationSettings, setMonetizationSettings] = useState<any[]>([])
  const [monetizationPlans, setMonetizationPlans] = useState<any[]>([])
  const [monetizationDashboard, setMonetizationDashboard] = useState<any>(null)
  const [adminSubTab, setAdminSubTab] = useState<AdminSubTab>('listings')
  const [editingPlan, setEditingPlan] = useState<any>(null)
  const [planForm, setPlanForm] = useState<Record<string, any>>({ name: '', description: '', price: '', durationDays: '30', maxListings: '', maxBoostsPerMonth: '0', isActive: false, sortOrder: '0' })

  // Auction feature flag
  const [auctionEnabled, setAuctionEnabledState] = useState(false)

  // Proximity filter (shared with the public page)
  const nearMe = useNearMe()
  const { active: nearMeActive, setActive: setNearMeActive, location: userLocation, radiusKm } = nearMe

  // Animal list for auto-populate
  const [userAnimals, setUserAnimals] = useState<any[]>([])
  const [selectedAnimalId, setSelectedAnimalId] = useState('')
  const [uploadingImages, setUploadingImages] = useState(false)
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 })
  const [uploadingVideo, setUploadingVideo] = useState(false)
  const [videoProgress, setVideoProgress] = useState<number | null>(null)

  // Load auction enabled state on mount
  useEffect(() => {
    apiService.getAuctionEnabled().then((res: any) => {
      setAuctionEnabledState(res?.data?.enabled === true)
    }).catch(() => setAuctionEnabledState(false))
  }, [])

  // ── Draft: a half-written listing survives a refresh or a dropped connection (this device only) ──
  const draftKey = user?.id ? `mp-sell-draft-${user.id}` : null
  const clearSellDraft = () => { try { if (draftKey) localStorage.removeItem(draftKey) } catch { /* storage unavailable - nothing to clear */ } }
  const [draftChecked, setDraftChecked] = useState(false)
  useEffect(() => {
    if (!draftKey || draftChecked) return
    setDraftChecked(true)
    try {
      const raw = localStorage.getItem(draftKey)
      if (raw) {
        const saved = JSON.parse(raw)
        if (saved && typeof saved === 'object') {
          setSellForm({ ...blankSellForm(), ...saved, contactPhone: saved.contactPhone || user?.phone || '' })
          setSuccessMsg(t('marketplace.sell.draftRestored'))
          return
        }
      }
    } catch { /* unreadable draft - start fresh */ }
    // No draft: pre-fill the phone from the profile so it is not retyped on every listing
    if (user?.phone) setSellForm(f => (f.contactPhone ? f : { ...f, contactPhone: user.phone }))
  }, [draftKey, draftChecked, user?.phone, t])
  useEffect(() => {
    if (!draftKey || !draftChecked) return
    const meaningful = sellForm.title || sellForm.description || sellForm.images?.length || sellForm.videoUrl || sellForm.species
    const id = setTimeout(() => {
      try {
        if (meaningful) localStorage.setItem(draftKey, JSON.stringify(sellForm))
      } catch { /* storage full or blocked - the form still works, it just is not saved */ }
    }, 600)
    return () => clearTimeout(id)
  }, [sellForm, draftKey, draftChecked])
  const startOverSellForm = () => {
    setSellForm({ ...blankSellForm(), contactPhone: user?.phone || '' })
    setSelectedAnimalId(''); setSellStep(0); setFieldErrors({}); clearSellDraft()
  }

  const fetchDashboard = useCallback(async () => {
    try { const res = await apiService.getMarketplaceDashboard(); setDashboard(res.data) } catch { setError(t('marketplace.errors.dashboardLoadFailed')) }
  }, [t])

  // Load user's animals for auto-populate
  useEffect(() => {
    const loadAnimals = async () => {
      try {
        const res = await apiService.listAnimals({ limit: 200 })
        const list = res.data?.animals || res.data?.items || (Array.isArray(res.data) ? res.data : [])
        setUserAnimals(list)
      } catch { setUserAnimals([]) }
    }
    loadAnimals()
  }, [])

  const aliasResolver = useRef<(text: string) => string[]>(() => [])
  aliasResolver.current = (text: string) => resolveSearchAliases(text, SPECIES_LIST, breedsForSpecies, sp => speciesLabel(sp, t), breedLabel)

  const fetchListings = useCallback(async () => {
    setLoading(true)
    try {
      const params: any = { status: 'active', ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }
      if (sortBy) params.sortBy = sortBy
      // Search in the person's own language: resolve what they typed to canonical breed/species names
      if (filters.search) { const aliases = aliasResolver.current(filters.search); if (aliases.length) params.searchAliases = aliases.join('|') }
      if (nearMeActive && userLocation) {
        params.userLat = userLocation.lat
        params.userLng = userLocation.lng
        params.radiusKm = radiusKm
        if (!params.sortBy) params.sortBy = 'distance'
      }
      const res = await apiService.listMarketplaceListings(params)
      setListings(res.data?.items || [])
      setTotalListings(res.data?.total || 0)
    } catch { setListings([]); setTotalListings(0) }
    setLoading(false)
  }, [filters, sortBy, nearMeActive, userLocation, radiusKm, page])

  // ── Engagement data loaders ──
  const loadFavoriteIds = useCallback(async () => {
    try { const res = await apiService.getMarketplaceFavoriteIds(); setFavoriteIds(new Set(res.data?.ids || [])) } catch { setError(t('marketplace.errors.favoritesLoadFailed')) }
  }, [t])

  const loadUnreadCount = useCallback(async () => {
    try { const res = await apiService.getMarketplaceUnreadCount(); setUnreadCount(res.data?.unread || 0) } catch {}
  }, [])

  const fetchThreads = useCallback(async () => {
    try { const res = await apiService.listMarketplaceThreads(); setThreads(res.data?.items || []) } catch { setThreads([]) }
  }, [])

  const fetchFavorites = useCallback(async () => {
    try { const res = await apiService.listMarketplaceFavorites(); setFavorites(res.data?.items || []) } catch { setFavorites([]) }
  }, [])

  const fetchSavedSearches = useCallback(async () => {
    try { const res = await apiService.listMarketplaceSavedSearches(); setSavedSearches(res.data?.items || []) } catch { setSavedSearches([]) }
  }, [])

  const openThread = useCallback(async (thread: MarketplaceThread) => {
    setActiveThread(thread)
    try {
      const res = await apiService.getMarketplaceThreadMessages(thread.id)
      setThreadMessages(res.data?.items || [])
      loadUnreadCount(); fetchThreads()
    } catch { setThreadMessages([]) }
  }, [loadUnreadCount, fetchThreads])

  const refreshActiveThread = useCallback(async () => {
    if (activeThread) {
      try { const res = await apiService.getMarketplaceThreadMessages(activeThread.id); setThreadMessages(res.data?.items || []) } catch {}
    }
    fetchThreads(); loadUnreadCount()
  }, [activeThread, fetchThreads, loadUnreadCount])

  const sendMessage = async () => {
    if (!activeThread || !messageDraft.trim()) return
    const body = messageDraft.trim()
    setMessageDraft('')
    try {
      await apiService.sendMarketplaceMessage(activeThread.id, body)
      const res = await apiService.getMarketplaceThreadMessages(activeThread.id)
      setThreadMessages(res.data?.items || [])
      fetchThreads()
    } catch (e: any) { setError(userMessage(e)); setMessageDraft(body) }
  }

  const toggleFavorite = async (listingId: string) => {
    const isFav = favoriteIds.has(listingId)
    // Optimistic update
    setFavoriteIds(prev => { const n = new Set(prev); if (isFav) n.delete(listingId); else n.add(listingId); return n })
    try {
      if (isFav) await apiService.removeMarketplaceFavorite(listingId)
      else await apiService.addMarketplaceFavorite(listingId)
      if (tab === 'favorites') fetchFavorites()
    } catch (e: any) {
      // Revert on failure
      setFavoriteIds(prev => { const n = new Set(prev); if (isFav) n.add(listingId); else n.delete(listingId); return n })
      setError(userMessage(e))
    }
  }

  const messageSeller = async (listing: MarketplaceListing) => {
    try {
      const res = await apiService.startMarketplaceThread(listing.id)
      const thread: MarketplaceThread = { ...res.data, listing_title: listing.title }
      setSelectedListing(null)
      setTab('messages')
      fetchThreads()
      openThread(thread)
    } catch (e: any) { setError(userMessage(e)) }
  }

  const saveCurrentSearch = async () => {
    const name = saveSearchName.trim() || (filters.species || filters.category || t('marketplace.engagement.mySearch'))
    try {
      await apiService.createMarketplaceSavedSearch({ name, filters, alertsEnabled: true })
      setSuccessMsg(t('marketplace.engagement.searchSaved'))
      setShowSaveSearch(false); setSaveSearchName('')
      fetchSavedSearches()
    } catch (e: any) { setError(userMessage(e)) }
  }

  const applySavedSearch = (s: MarketplaceSavedSearch) => {
    setFilters((s.filters || {}) as Record<string, string>)
    setTab('browse')
  }

  // ── Price suggestion from live market data (reuses getMarketPrices) ──
  const fetchPriceHint = useCallback(async (species?: string, breed?: string) => {
    if (!species) { setPriceHint(null); return }
    try {
      const res = await apiService.getMarketPrices({ species: species.toLowerCase() })
      const rows: any[] = res.data || []
      let matching = breed ? rows.filter(r => (r.breed || '').toLowerCase() === breed.toLowerCase()) : rows
      if (matching.length === 0) matching = rows
      const totalCount = matching.reduce((s, r) => s + (+r.total_listings || 0), 0)
      if (totalCount === 0) { setPriceHint(null); return }
      const avg = matching.reduce((s, r) => s + (+r.avg_price || 0) * (+r.total_listings || 0), 0) / totalCount
      const min = Math.min(...matching.map(r => +r.min_price || Infinity))
      const max = Math.max(...matching.map(r => +r.max_price || 0))
      setPriceHint({ avg: Math.round(avg), min: isFinite(min) ? Math.round(min) : 0, max: Math.round(max), count: totalCount })
    } catch { setPriceHint(null) }
  }, [])

  useEffect(() => {
    if (tab === 'sell') fetchPriceHint(sellForm.species, sellForm.breed)
  }, [sellForm.species, sellForm.breed, tab, fetchPriceHint])

  // ── Geocoding-lite: fill listing coordinates from the device location ──
  const useMyLocationForListing = () => {
    if (!navigator.geolocation) { setError(t('marketplace.proximity.notSupported', 'Geolocation not supported by your browser')); return }
    setGeoLocating(true)
    navigator.geolocation.getCurrentPosition(
      pos => {
        setSellForm(f => ({ ...f, latitude: String(pos.coords.latitude), longitude: String(pos.coords.longitude) }))
        setGeoLocating(false)
        setSuccessMsg(t('marketplace.sell.locationCaptured'))
      },
      () => { setGeoLocating(false); setError(t('marketplace.proximity.denied', 'Location access denied. Please enable it in browser settings.')) }
    )
  }

  // Handle video upload for the sell form
  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // A phone that can shrink the video accepts a big original; one that cannot is held to the upload limit
    const shrinkable = canCompressVideo()
    const rawCapMb = shrinkable ? VIDEO_MAX_ORIGINAL_MB : MAX_VIDEO_SIZE_MB
    if (file.size > rawCapMb * 1024 * 1024) {
      setError(t('marketplace.sell.videoTooLarge', { maxMb: rawCapMb, defaultValue: `Video is too large - max ${rawCapMb}MB` }))
      e.target.value = ''
      return
    }

    // Fail fast on the device before spending mobile data on an upload
    // the backend will reject anyway.
    try {
      const duration = await readVideoDuration(file)
      if (duration > MAX_VIDEO_DURATION_SECONDS) {
        setError(t('marketplace.sell.videoTooLong', { maxSec: MAX_VIDEO_DURATION_SECONDS, defaultValue: `Video is too long - max ${MAX_VIDEO_DURATION_SECONDS} seconds` }))
        e.target.value = ''
        return
      }
    } catch {
      // Couldn't read duration client-side (unsupported format/browser) -
      // let the backend's authoritative check catch it instead of blocking upload.
    }

    setUploadingVideo(true)
    try {
      // Make it smaller on the phone first (720p): far less mobile data and a much lower chance of a failed upload
      let toUpload = file
      if (shrinkable) {
        setVideoProgress(0)
        toUpload = await compressVideo(file, f => setVideoProgress(f))
        setVideoProgress(null)
      }
      if (toUpload.size > MAX_VIDEO_SIZE_MB * 1024 * 1024) {
        setError(t('marketplace.sell.videoTooLarge', { maxMb: MAX_VIDEO_SIZE_MB, defaultValue: `Video is too large - max ${MAX_VIDEO_SIZE_MB}MB` }))
        setUploadingVideo(false)
        e.target.value = ''
        return
      }
      const res = await apiService.uploadVideoFile(toUpload, 'marketplace')
      rememberUpload(res)
      const url = res.url || res.fileUrl
      if (url) { sf('videoUrl', url); setSuccessMsg(t('marketplace.sell.videoUploaded')) }
    } catch (err: any) {
      const apiErr = err?.response?.data?.error // guard-ok: reads the structured error CODE, never shown
      if (apiErr?.code === 'VIDEO_TOO_LONG') {
        setError(t('marketplace.sell.videoTooLong', { maxSec: apiErr.maxSeconds || MAX_VIDEO_DURATION_SECONDS, defaultValue: `Video is too long - max ${MAX_VIDEO_DURATION_SECONDS} seconds` }))
      } else {
        setError(userMessage(err, 'marketplace.sell.uploadFailed', 'Upload failed'))
      }
    }
    setVideoProgress(null)
    setUploadingVideo(false)
    e.target.value = ''
  }

  const toggleSearchAlerts = async (s: MarketplaceSavedSearch) => {
    try { await apiService.updateMarketplaceSavedSearch(s.id, { alertsEnabled: !s.alertsEnabled }); fetchSavedSearches() }
    catch (e: any) { setError(userMessage(e)) }
  }

  const deleteSavedSearch = async (id: string) => {
    try { await apiService.deleteMarketplaceSavedSearch(id); fetchSavedSearches() }
    catch (e: any) { setError(userMessage(e)) }
  }

  // ── Phase 5: config, reports, funnel ──
  const loadConfig = useCallback(async () => {
    try { const res = await apiService.getMarketplaceConfig(); setMpConfig(res.data) } catch {}
  }, [])

  const submitReport = async () => {
    if (!reportModal || !reportReason) return
    try {
      await apiService.reportMarketplaceListing(reportModal.listingId, reportReason, reportDetails || undefined)
      setSuccessMsg(t('marketplace.report.submitted'))
      setReportModal(null); setReportReason(''); setReportDetails('')
    } catch (e: any) { setError(userMessage(e)) }
  }

  // Pre-purchase vet check - funnel into a paid consultation (the revenue layer)
  const bookVetCheck = (listing: MarketplaceListing) => {
    const params = new URLSearchParams({ purpose: 'pre_purchase_check' })
    if (listing.species) params.set('species', String(listing.species))
    navigate(`/find-doctor?${params.toString()}`)
  }

  const fetchAdminReports = async (status = adminReportFilter) => {
    try { const res = await apiService.adminListMarketplaceReports(status || undefined); setAdminReports(res.data?.items || []) } catch { setAdminReports([]) }
  }

  const resolveReport = async (id: string, status: string, videoReason?: string) => {
    try {
      await apiService.adminResolveMarketplaceReport(id, status, adminReportResolution[id] || undefined, videoReason)
      setSuccessMsg(t('marketplace.report.resolved'))
      fetchAdminReports()
    } catch (e: any) { setError(userMessage(e)) }
  }

  useEffect(() => { fetchDashboard(); fetchListings(); loadFavoriteIds(); loadUnreadCount(); loadConfig() }, [])
  useAutoRefresh('marketplace', fetchListings)
  useAutoRefresh('marketplace-messages', refreshActiveThread)
  useAutoRefresh('marketplace-saved-searches', fetchSavedSearches)
  // Reset to first page whenever the query changes
  useEffect(() => { setPage(0) }, [filters, sortBy, nearMeActive])
  useEffect(() => { fetchListings() }, [filters, sortBy, page, nearMeActive, userLocation, radiusKm])

  const viewListing = async (listing: MarketplaceListing) => {
    try {
      const res = await apiService.getMarketplaceListing(listing.id)
      setSelectedListing(res.data)
      const lt = g(listing, 'listingType', 'listing_type')
      if (lt === 'auction') {
        const bidsRes = await apiService.listMarketplaceBids(listing.id)
        setBids(bidsRes.data?.items || [])
      }
    } catch (e: any) { setError(userMessage(e)) }
  }

  // Shared by the dashboard and favorites tabs: switch to Browse and open a listing's detail.
  const viewListingFromTab = (listing: MarketplaceListing) => { setTab('browse'); viewListing(listing) }

  const createListing = async () => {
    if (!sellForm.title.trim()) { setError(t('marketplace.sell.titleRequired')); setFieldErrors({ title: t('marketplace.sell.titleRequired') }); return }
    try {
      const payload: any = { ...sellForm }
      payload.price = +payload.price || null
      payload.quantity = +payload.quantity || 1
      payload.animalAgeMonths = +payload.animalAgeMonths || null
      payload.animalWeightKg = +payload.animalWeightKg || null
      payload.lactationNumber = +payload.lactationNumber || null
      payload.dailyMilkYield = +payload.dailyMilkYield || null
      payload.pregnancyMonth = +payload.pregnancyMonth || null
      payload.reservePrice = +payload.reservePrice || null
      payload.latitude = +payload.latitude || null
      payload.longitude = +payload.longitude || null
      payload.tags = typeof payload.tags === 'string' ? payload.tags.split(',').map((t: string) => t.trim()).filter(Boolean) : payload.tags
      // Normalize enum fields to lowercase to match Joi schema
      if (payload.gender) payload.gender = (payload.gender as string).toLowerCase()
      if (payload.species) payload.species = (payload.species as string).toLowerCase()
      // An animal still under a meat withdrawal: the server warns, the seller confirms or stops.
      await sendWithWithdrawalConfirm(confirmWithdrawal => apiService.createMarketplaceListing(confirmWithdrawal ? { ...payload, confirmWithdrawal } : payload), t)
      // Animal-category listings go through admin review before appearing publicly
      const needsReview = ['animal', 'semen_embryo'].includes(payload.category)
      setSuccessMsg(needsReview ? t('marketplace.deal.submittedForReview') : t('marketplace.listingCreated'))
      commitUploads()
      setSellForm(blankSellForm())
      clearSellDraft()
      setSelectedAnimalId('')
      setSellStep(0); setTab('browse'); fetchListings(); fetchDashboard()
    } catch (e: any) { setError(userMessage(e)) }
  }

  // Auto-populate sell form from selected animal
  const handleAnimalSelect = (animalId: string) => {
    setSelectedAnimalId(animalId)
    if (!animalId) return
    const animal = userAnimals.find((a: any) => a.id === animalId)
    if (!animal) return
    const updates: Record<string, any> = { linkedAnimalId: animalId }
    // Basic info
    if (animal.species) updates.species = animal.species
    if (animal.breed) updates.breed = animal.breed
    if (animal.gender) updates.gender = animal.gender.toLowerCase()
    const animalClassVal = animal.animalClass || animal.animal_class
    if (animalClassVal) updates.animalClass = animalClassVal
    // Weight: prefer current_weight over weight
    const w = animal.currentWeight || animal.current_weight || animal.weight
    if (w) updates.animalWeightKg = String(w)
    // Age from date of birth
    if (animal.dateOfBirth || animal.date_of_birth) {
      const dob = new Date(animal.dateOfBirth || animal.date_of_birth)
      const months = Math.floor((Date.now() - dob.getTime()) / (1000 * 60 * 60 * 24 * 30.44))
      if (months > 0) updates.animalAgeMonths = String(months)
    }
    // Breeding / pregnancy status. Only a CONFIRMED pregnancy is advertised: an animal that has
    // merely been served ("bred") used to be listed as pregnant, which tells a buyer something the
    // farmer does not yet know. One vocabulary now (constants/breedingStatus.ts).
    const bs = animal.breedingStatus || animal.breeding_status
    if (bs) updates.pregnancyStatus = listingPregnancyStatus(bs)
    // Milk facts the farmer already recorded on the animal - not retyped on the listing. The
    // lactation number of a milking animal is its count of births (parity).
    const milk = Number(animal.avgDailyMilkLitres ?? animal.avg_daily_milk_litres)
    if (Number.isFinite(milk) && milk > 0) updates.dailyMilkYield = String(milk)
    const births = Number(animal.parity)
    if (Number.isFinite(births) && births > 0 && updates.dailyMilkYield) updates.lactationNumber = String(births)
    // Registration number for breeder compliance
    const regNum = animal.registrationNumber || animal.registration_number
    if (regNum) updates.registrationNumber = regNum
    // Auto-generate title - prefer the species-correct class label ("Bullock")
    // over raw gender ("male") when the linked animal has one set
    const ageStr = updates.animalAgeMonths ? `${updates.animalAgeMonths}m` : ''
    const classTerm = animalClassVal ? findClassTerm(animal.species, animalClassVal) : undefined
    const genderStr = classTerm ? ` ${resolveLabel(classTerm, t)}` : (animal.gender ? ` ${animal.gender}` : '')
    updates.title = `${animal.name} - ${animal.species ? speciesLabel(animal.species, t) : ''}${animal.breed ? ' ' + animal.breed : ''}${genderStr}${ageStr ? ', ' + ageStr : ''}`.trim()
    // Auto-generate the description from the profile, in the seller's language. U18: the animal's medical notes are
    // private (vet and owner only) and are never copied into a public ad; the seller writes what buyers should know.
    const descParts: string[] = []
    if (animal.name) descParts.push(t('marketplace.sell.autoName', { value: animal.name }))
    if (animal.breed) descParts.push(t('marketplace.sell.autoBreed', { value: animal.breed }))
    if (animal.color) descParts.push(t('marketplace.sell.autoColor', { value: animal.color }))
    if (animal.isNeutered || animal.is_neutered) descParts.push(t('marketplace.sell.autoNeutered'))
    if (descParts.length > 0) updates.description = descParts.join('\n')
    setSellForm((prev: Record<string, any>) => ({ ...prev, ...updates }))
    setSuccessMsg(t('marketplace.sell.autoPopulated'))
  }

  // Handle image upload
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    const room = MAX_LISTING_IMAGES - (sellForm.images?.length || 0)
    if (room <= 0) { setError(t('marketplace.sell.photoLimit', { max: MAX_LISTING_IMAGES })); return }
    const batch = files.slice(0, room)

    setUploadingImages(true)
    setUploadProgress({ done: 0, total: batch.length })
    let failed = 0
    let rejectedMessage = ''
    // One photo at a time: each is shrunk on the phone first (a 6 MB camera photo becomes a few hundred KB),
    // and one that fails never blocks the others - the farmer keeps every photo that did go through.
    for (const original of batch) {
      try {
        const file = await compressImage(original)
        if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) { failed++ } else {
          const res = await apiService.uploadImageFile(file, 'marketplace')
          rememberUpload(res)
          const url = res.url || res.fileUrl
          if (url) setSellForm((prev: Record<string, any>) => ({ ...prev, images: [...(prev.images || []), url].slice(0, MAX_LISTING_IMAGES) }))
          else failed++
        }
      } catch (err: any) {
        failed++
        // A photo the automatic check turned away comes with its own plain explanation - show that one
        const apiErr = err?.response?.data?.error // guard-ok: reads the structured error CODE, never shown
        if (apiErr?.code === 'MEDIA_REJECTED') rejectedMessage = userMessage(err)
      }
      setUploadProgress(p => ({ done: p.done + 1, total: p.total }))
    }
    if (rejectedMessage) setError(rejectedMessage)
    else if (failed > 0) setError(t('marketplace.sell.photosFailed', { count: failed }))
    else if (files.length > room) setSuccessMsg(t('marketplace.sell.photoLimit', { max: MAX_LISTING_IMAGES }))
    setUploadingImages(false)
  }

  // U16/U17: one action at a time - a second tap while the first is on its way does nothing, and the button says so.
  const [actionBusy, setActionBusy] = useState(false)
  const busyRef = useRef(false)
  const runOnce = async (fn: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true; setActionBusy(true); setError('')
    try { await fn() } finally { busyRef.current = false; setActionBusy(false) }
  }

  const placeBid = () => runOnce(async () => {
    if (!selectedListing) return
    // U17: an empty or zero bid is said, not ignored.
    if (!(+bidAmount > 0)) { setError(t('marketplace.detail.bidAmountRequired')); return }
    try {
      await apiService.placeMarketplaceBid(selectedListing.id, { amount: +bidAmount, message: bidMessage })
      setSuccessMsg(t('marketplace.bidPlaced')); setBidAmount(''); setBidMessage(''); viewListing(selectedListing)
    } catch (e: any) { setError(userMessage(e, 'marketplace.errors.generic')) }
  })

  // Free classifieds: reserving holds the listing while buyer and seller
  // connect and settle directly - no payment happens on the platform
  const reserveListing = (listing: MarketplaceListing) => runOnce(async () => {
    if (listing.price == null) {
      // "Contact for fee" listing - send inquiry instead of reserving
      try {
        await apiService.createInquiry(listing.id, '')
        setSuccessMsg(t('marketplace.inquirySent', 'Inquiry sent! The seller will be notified.'))
        setSelectedListing(null)
      } catch (e: any) { setError(userMessage(e)) }
      return
    }
    try {
      await apiService.createMarketplaceOrder({ listingId: listing.id, quantity: 1 })
      setSuccessMsg(t('marketplace.deal.reserveSuccess'))
      fetchListings(); fetchDashboard()
      // Re-open the listing: the reservation reveals the seller's contact details
      viewListing(listing)
    } catch (e: any) { setError(userMessage(e)) }
  })

  // ── My listings: the seller's own listings in every state, with edit / mark sold / delete ──
  const fetchMyListings = useCallback(async () => {
    if (!user?.id) return
    setMyLoading(true)
    try {
      const res = await apiService.listMarketplaceListings({ sellerId: user.id, status: '', limit: 100 })
      setMyListings((res.data?.items || []).filter((l: MarketplaceListing) => l.status !== 'deleted'))
    } catch { setMyListings([]); setError(t('marketplace.mine.loadFailed')) }
    setMyLoading(false)
  }, [user?.id, t])

  const saveMyListing = async (id: string, patch: { title: string; price: number | null; description: string }): Promise<boolean> => {
    try {
      await apiService.updateMarketplaceListing(id, patch)
      setSuccessMsg(t('marketplace.mine.saved'))
      fetchMyListings(); fetchListings()
      return true
    } catch (e: any) { setError(userMessage(e)); return false }
  }
  const loadContactViews = async (id: string): Promise<Array<{ first_name: string; last_initial: string; channel: string; created_at: string }>> => {
    try { const res = await apiService.listMarketplaceContactViews(id); return res.data?.items || [] }
    catch (e: any) { setError(userMessage(e)); return [] }
  }
  const markMyListingSold = async (id: string) => {
    try { await apiService.updateMarketplaceListing(id, { status: 'sold' }); setSuccessMsg(t('marketplace.mine.soldDone')); fetchMyListings(); fetchListings(); fetchDashboard() }
    catch (e: any) { setError(userMessage(e)) }
  }
  const deleteMyListing = async (id: string) => {
    try { await apiService.deleteMarketplaceListing(id); setSuccessMsg(t('marketplace.mine.deleted')); fetchMyListings(); fetchListings(); fetchDashboard() }
    catch (e: any) { setError(userMessage(e)) }
  }

  const fetchOrders = async (role: 'buyer' | 'seller' = orderRole) => {
    try { const res = await apiService.listMarketplaceOrders(role); setOrders(res.data?.items || []) } catch { setOrders([]) }
  }

  // ── Deal handshake actions (settlement happens off-platform) ──
  const confirmDeal = (orderId: string) => runOnce(async () => {
    try {
      await apiService.confirmMarketplaceDeal(orderId, dealPaymentMethod[orderId] || undefined)
      setSuccessMsg(t('marketplace.deal.confirmRecorded'))
      fetchOrders(orderRole); fetchListings(); fetchDashboard()
    } catch (e: any) { setError(userMessage(e)) }
  })

  const cancelDeal = (orderId: string) => runOnce(async () => {
    try {
      await apiService.cancelMarketplaceDeal(orderId)
      setSuccessMsg(t('marketplace.deal.dealCancelled'))
      fetchOrders(orderRole); fetchListings(); fetchDashboard()
    } catch (e: any) { setError(userMessage(e)) }
  })

  const [respondingInquiryId, setRespondingInquiryId] = useState<string | null>(null)
  // The seller answers an inquiry; sharing the phone is their choice, made per answer (the number stays masked until they do).
  const respondInquiry = async (inquiryId: string, revealContact: boolean) => {
    if (respondingInquiryId) return
    setRespondingInquiryId(inquiryId); setError('')
    try { await apiService.respondToInquiry(inquiryId, revealContact); setSuccessMsg(t('marketplace.orders.inquiryAnswered')); await fetchInquiries('seller') }
    catch (e: any) { setError(userMessage(e, 'marketplace.errors.generic')) } finally { setRespondingInquiryId(null) }
  }

  const fetchInquiries = async (role: 'buyer' | 'seller' = orderRole) => {
    try { const res = await apiService.listInquiries(role); setInquiries(Array.isArray(res.data) ? res.data : []) } catch { setInquiries([]) }
  }

  const fetchMarketPrices = async () => {
    try { const res = await apiService.getMarketPrices({}); setMarketPrices(res.data || []) } catch { setMarketPrices([]) }
  }

  const fetchAdminData = async () => {
    try {
      const [listRes, statsRes] = await Promise.all([
        apiService.adminListMarketplaceListings({ adminApproved: adminFilter || undefined }),
        apiService.adminGetMarketplaceStats(),
      ])
      setAdminListings(listRes.data?.items || [])
      setAdminStats(statsRes.data || null)
    } catch { setError(t('marketplace.errors.adminDataLoadFailed')) }
  }

  const fetchMonetizationSettings = async () => {
    try {
      const [settingsRes, plansRes, dashRes] = await Promise.all([
        apiService.getMonetizationSettings(),
        apiService.getMonetizationPlans(),
        apiService.getMonetizationDashboard(),
      ])
      setMonetizationSettings(settingsRes.data || [])
      setMonetizationPlans(plansRes.data || [])
      setMonetizationDashboard(dashRes.data || null)
    } catch { setError(t('marketplace.errors.monetizationLoadFailed')) }
  }

  const handleToggleSetting = async (key: string, current: boolean) => {
    try {
      await apiService.updateMonetizationSetting(key, { isEnabled: !current })
      setSuccessMsg(t('marketplace.monetization.settingUpdated'))
      fetchMonetizationSettings()
    } catch (e: any) { setError(userMessage(e)) }
  }

  const handleSavePlan = async () => {
    try {
      const data = {
        name: planForm.name, description: planForm.description,
        price: parseFloat(planForm.price) || 0, durationDays: parseInt(planForm.durationDays) || 30,
        maxListings: planForm.maxListings ? parseInt(planForm.maxListings) : null,
        maxBoostsPerMonth: parseInt(planForm.maxBoostsPerMonth) || 0,
        isActive: planForm.isActive, sortOrder: parseInt(planForm.sortOrder) || 0,
      }
      if (editingPlan) {
        await apiService.updateMonetizationPlan(editingPlan.id, data)
      } else {
        await apiService.createMonetizationPlan(data)
      }
      setSuccessMsg(editingPlan ? t('marketplace.monetization.planUpdated') : t('marketplace.monetization.planCreated'))
      setEditingPlan(null)
      setPlanForm({ name: '', description: '', price: '', durationDays: '30', maxListings: '', maxBoostsPerMonth: '0', isActive: false, sortOrder: '0' })
      fetchMonetizationSettings()
    } catch (e: any) { setError(userMessage(e)) }
  }

  const handleDeletePlan = async (id: string) => {
    try {
      await apiService.deleteMonetizationPlan(id)
      setSuccessMsg(t('marketplace.monetization.planDeleted'))
      fetchMonetizationSettings()
    } catch (e: any) { setError(userMessage(e)) }
  }

  const handleTogglePlanActive = async (plan: any) => {
    try {
      await apiService.updateMonetizationPlan(plan.id, { isActive: !plan.is_active })
      fetchMonetizationSettings()
    } catch (e: any) { setError(userMessage(e)) }
  }

  const handleAdminApprove = async (id: string) => {
    try { await apiService.adminApproveMarketplaceListing(id); setSuccessMsg(t('marketplace.admin.listingApproved')); fetchAdminData() } catch (e: any) { setError(userMessage(e)) }
  }

  const handleAdminReject = async (id: string) => {
    if (!adminRejectReason.trim()) { setError(t('marketplace.admin.rejectionRequired')); return }
    try { await apiService.adminRejectMarketplaceListing(id, adminRejectReason); setSuccessMsg(t('marketplace.admin.listingRejected')); setAdminRejectReason(''); fetchAdminData() } catch (e: any) { setError(userMessage(e)) }
  }

  const handleToggleHotDeal = async (id: string, current: boolean) => {
    try { await apiService.adminToggleHotDeal(id, !current); fetchAdminData() } catch (e: any) { setError(userMessage(e)) }
  }

  const handleToggleFeatured = async (id: string, current: boolean) => {
    try { await apiService.adminToggleFeatured(id, !current); fetchAdminData() } catch (e: any) { setError(userMessage(e)) }
  }

  const updateFilter = (key: string, value: string) => setFilters(f => value ? { ...f, [key]: value } : (() => { const n = { ...f }; delete n[key]; return n })())
  const sf = (key: string, value: any) => setSellForm(f => ({ ...f, [key]: value }))


  const handleAdminAuctionToggle = async () => {
    try {
      await apiService.setAuctionEnabled(!auctionEnabled)
      setAuctionEnabledState(!auctionEnabled)
      setSuccessMsg(auctionEnabled ? t('marketplace.admin.auctionDisabled', 'Auction feature disabled') : t('marketplace.admin.auctionEnabled', 'Auction feature enabled'))
    } catch (e: any) { setError(userMessage(e)) }
  }

  // ── Browse/Sell/Orders/Admin tab prop-wiring handlers ──
  const handleClearAllFilters = () => { setFilters({}); setSortBy(''); setNearMeActive(false) }
  const handleBuyNow = () => { if (selectedListing) reserveListing(selectedListing) }
  const handleBack = () => setSelectedListing(null)
  const handleRequestContact = async () => {
    if (!selectedListing) return
    try {
      await apiService.createInquiry(selectedListing.id, '')
      setSuccessMsg(t('marketplace.inquirySent', 'Inquiry sent! The seller will be notified.'))
      viewListing(selectedListing)
    } catch (e: any) { setError(userMessage(e)) }
  }
  // Buyer taps Call / WhatsApp: ask the server for the number (it logs the tap and enforces the daily cap).
  // A refusal comes back as a plain sentence from the server and is shown as is.
  const handleRevealContact = async (channel: 'call' | 'whatsapp'): Promise<string | null> => {
    if (!selectedListing) return null
    try {
      const res = await apiService.revealMarketplaceContact(selectedListing.id, channel)
      return res.data?.phone || null
    } catch (e: any) { setError(userMessage(e)); return null }
  }
  const handleMessageSellerClick = () => { if (selectedListing) messageSeller(selectedListing) }
  const handleReportClick = () => { if (selectedListing) setReportModal({ listingId: selectedListing.id, title: selectedListing.title, hasVideo: !!((selectedListing as any).video_url || (selectedListing as any).videoUrl) }) }
  const handleBookVetCheckClick = () => { if (selectedListing) bookVetCheck(selectedListing) }

  const handleClearFieldError = (key: string) => setFieldErrors(prev => { const n = { ...prev }; delete n[key]; return n })
  const handleCopyId = (id: string) => {
    navigator.clipboard?.writeText(id).then(() => {
      setCopiedId(id)
      setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1500)
    }).catch(() => setError(t('common.copyFailed')))
  }
  const handleSellStep0Next = () => {
    if (!sellForm.title.trim()) {
      setError(t('marketplace.sell.titleRequired'))
      setFieldErrors({ title: t('marketplace.sell.titleRequired') })
      return
    }
    setFieldErrors({})
    setSellStep(2)
  }

  const handleOrderRoleChange = (role: 'buyer' | 'seller') => { setOrderRole(role); fetchOrders(role); fetchInquiries(role) }
  const handleDealPaymentMethodChange = (orderId: string, method: string) => setDealPaymentMethod(prev => ({ ...prev, [orderId]: method }))

  const handleAdminSubTabChange = (st: AdminSubTab) => { setAdminSubTab(st); if (st === 'reports') fetchAdminReports() }
  const handleAdminFilterChange = (v: string) => { setAdminFilter(v); fetchAdminData() }
  const handleAdminTitleClick = (l: MarketplaceListing) => viewListingFromTab(l)
  const handleAdminReportFilterChange = (v: string) => { setAdminReportFilter(v); fetchAdminReports(v) }
  const handleAdminReportViewListing = (listingId: string, title: string) => { setTab('browse'); viewListing({ id: listingId, title } as MarketplaceListing) }
  const handleAdminResolutionChange = (id: string, v: string) => setAdminReportResolution(prev => ({ ...prev, [id]: v }))
  const handleEditPlan = (p: any) => {
    setEditingPlan(p)
    setPlanForm({
      name: p.name, description: p.description || '', price: String(p.price),
      durationDays: String(p.duration_days), maxListings: p.max_listings ? String(p.max_listings) : '',
      maxBoostsPerMonth: String(p.max_boosts_per_month || 0), isActive: p.is_active, sortOrder: String(p.sort_order || 0),
    })
  }
  const handleCancelEditPlan = () => {
    setEditingPlan(null)
    setPlanForm({ name: '', description: '', price: '', durationDays: '30', maxListings: '', maxBoostsPerMonth: '0', isActive: false, sortOrder: '0' })
  }

  // ─── Navigation: four destinations (Browse · Sell · Messages · Me), sections inside two of them ───
  // One set of destinations on every device; the bottom bar of the phone layout stays the app's own.
  const goTab = (key: TabKey) => {
    setTab(key); setSelectedListing(null)
    if (key === 'orders') { fetchOrders(); fetchInquiries() }
    if (key === 'mine') fetchMyListings()
    if (key === 'prices') fetchMarketPrices()
    if (key === 'admin') { fetchAdminData(); fetchMonetizationSettings() }
    if (key === 'auctions') { setFilters({ listingType: 'auction' }); fetchListings() }
    if (key === 'browse') setFilters(f => { if (f.listingType !== 'auction') return f; const n = { ...f }; delete n.listingType; return n })
    if (key === 'messages') { fetchThreads(); loadUnreadCount(); setActiveThread(null) }
    if (key === 'favorites') { fetchFavorites(); loadFavoriteIds() }
    if (key === 'saved') fetchSavedSearches()
  }
  // Auctions: always shown to admin (to manage the toggle), hidden from others when disabled
  const browseSections: Array<[TabKey, string]> = [
    ['browse', t('marketplace.tabs.browse')],
    ...(auctionEnabled || isAdmin ? [['auctions', t('marketplace.tabs.auctions')] as [TabKey, string]] : []),
    ['prices', t('marketplace.tabs.prices')],
  ]
  const meSections: Array<[TabKey, string]> = [
    ['mine', t('marketplace.tabs.mine')], ['dashboard', t('marketplace.tabs.dashboard')], ['favorites', t('marketplace.tabs.favorites')],
    ['saved', t('marketplace.tabs.saved')], ['orders', t('marketplace.tabs.orders')],
  ]
  const destinations: Array<{ id: string; icon: string; label: string; badge?: number; first: TabKey; keys: TabKey[] }> = [
    { id: 'browse', icon: '🐾', label: t('marketplace.dest.browse'), first: 'browse', keys: browseSections.map(s => s[0]) },
    { id: 'sell', icon: '📝', label: t('marketplace.dest.sell'), first: 'sell', keys: ['sell'] },
    { id: 'messages', icon: '💬', label: t('marketplace.dest.messages'), badge: unreadCount, first: 'messages', keys: ['messages'] },
    { id: 'me', icon: '👤', label: t('marketplace.dest.me'), first: 'mine', keys: meSections.map(s => s[0]) },
    ...(isAdmin ? [{ id: 'admin', icon: '🛡️', label: t('marketplace.dest.admin'), first: 'admin' as TabKey, keys: ['admin'] as TabKey[] }] : []),
  ]
  const activeDestination = destinations.find(d => d.keys.includes(tab))
  const sections = activeDestination?.id === 'browse' ? browseSections : activeDestination?.id === 'me' ? meSections : []

  // ─── Sell Step Titles ───
  const sellSteps = [t('marketplace.sell.steps.photos'), t('marketplace.sell.steps.basicInfo'), t('marketplace.sell.steps.animalDetails'), t('marketplace.sell.steps.healthCerts'), t('marketplace.sell.steps.pricingLocation'), t('marketplace.sell.steps.reviewPublish')]

  return (
    <div className="module-page mp-page">
      <div className="module-header">
        <div>
          <h1>{t('marketplace.pageTitle')}</h1>
          <p className="page-subtitle">{t('marketplace.subtitle')}</p>
        </div>
      </div>

      {error && <div className="module-alert error">{error} <button onClick={() => setError('')}>✕</button></div>}
      {successMsg && <div className="module-alert success">{successMsg} <button onClick={() => setSuccessMsg('')}>✕</button></div>}

      {/* Report modal */}
      {reportModal && (
        <ReportModal
          reportModal={reportModal}
          reportReason={reportReason} onReasonChange={setReportReason}
          reportDetails={reportDetails} onDetailsChange={setReportDetails}
          onClose={() => setReportModal(null)} onSubmit={submitReport} t={t}
        />
      )}

      <nav className="mp-destinations" aria-label={t('marketplace.pageTitle')}>
        {destinations.map(d => (
          <button key={d.id} className={`mp-destination ${activeDestination?.id === d.id ? 'active' : ''}`}
            aria-current={activeDestination?.id === d.id ? 'page' : undefined}
            onClick={() => { if (activeDestination?.id !== d.id) goTab(d.first); else if (d.keys.length === 1) goTab(d.first) }}>
            <span className="mp-dest-icon" aria-hidden="true">{d.icon}</span>
            <span className="mp-dest-label">{d.label}</span>
            {!!d.badge && d.badge > 0 && <span className="mp-dest-badge" aria-label={String(d.badge)}>{d.badge > 99 ? '99+' : d.badge}</span>}
          </button>
        ))}
      </nav>
      {sections.length > 1 && (
        <div className="mp-sections" role="tablist">
          {sections.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} className={`mp-chip ${tab === key ? 'active' : ''}`} onClick={() => goTab(key)}>{label}</button>
          ))}
        </div>
      )}

      {/* ════════ DASHBOARD ════════ */}
      {tab === 'dashboard' && dashboard && (
        <DashboardTab
          dashboard={dashboard} formatCurrency={formatCurrency} speciesLabel={speciesLabel}
          onViewListing={viewListingFromTab}
          onFilterBySpecies={(species) => { setTab('browse'); updateFilter('species', species) }}
          t={t}
        />
      )}

      {/* ════════ BROWSE ════════ */}
      {(tab === 'browse' || tab === 'auctions') && (
        <BrowseTab
          busy={actionBusy}
          filters={filters} updateFilter={updateFilter} setFilters={setFilters}
          breedsForSpecies={breedsForSpecies} breedLabel={breedLabel}
          sortBy={sortBy} onSortByChange={setSortBy}
          categoryKeys={CATEGORY_KEYS} speciesList={SPECIES_LIST}
          classTermsForSpecies={classTermsForSpecies} resolveLabel={resolveLabel} speciesLabel={speciesLabel}
          onSearch={fetchListings} onClearAllFilters={handleClearAllFilters}
          nearMe={nearMe}
          treasureMount={mpConfig?.treasureMount}
          showSaveSearch={showSaveSearch} onShowSaveSearchChange={setShowSaveSearch}
          saveSearchName={saveSearchName} onSaveSearchNameChange={setSaveSearchName} onSaveCurrentSearch={saveCurrentSearch}
          loading={loading} listings={listings} favoriteIds={favoriteIds} onToggleFavorite={toggleFavorite} isAuthenticated={!!user}
          onViewListing={viewListing}
          totalListings={totalListings} pageSize={PAGE_SIZE} page={page} onPageChange={setPage}
          formatCurrency={formatCurrency}
          selectedListing={selectedListing} bids={bids}
          bidAmount={bidAmount} bidMessage={bidMessage} onBidAmountChange={setBidAmount} onBidMessageChange={setBidMessage}
          onPlaceBid={placeBid} onBuyNow={handleBuyNow} onBack={handleBack}
          isAdmin={isAdmin} onToggleHotDeal={handleToggleHotDeal} onToggleFeatured={handleToggleFeatured}
          userId={user?.id} onRequestContact={handleRequestContact} onRevealContact={handleRevealContact} onMessageSeller={handleMessageSellerClick} onReport={handleReportClick} onBookVetCheck={handleBookVetCheckClick}
          transport={mpConfig?.transport?.enabled && mpConfig.transport.url ? mpConfig.transport : undefined}
          t={t}
        />
      )}

      {/* ════════ SELL (Multi-Step) ════════ */}
      {tab === 'sell' && (
        <SellWizard
          sellSteps={sellSteps} sellStep={sellStep} onStepClick={setSellStep} onStartOver={startOverSellForm}
          photosProps={{
            sellForm, sf, setSellForm,
            maxListingImages: MAX_LISTING_IMAGES, minRecommendedPhotos: MIN_RECOMMENDED_PHOTOS, uploadingImages, uploadProgress, onImageUpload: handleImageUpload,
            uploadingVideo, videoProgress, onVideoUpload: handleVideoUpload, maxVideoDurationSeconds: MAX_VIDEO_DURATION_SECONDS, maxVideoSizeMb: MAX_VIDEO_SIZE_MB,
            onNext: () => setSellStep(1), t,
          }}
          step0Props={{
            sellForm, sf, fieldErrors, onClearFieldError: handleClearFieldError,
            userAnimals, selectedAnimalId, onAnimalSelect: handleAnimalSelect,
            copiedId, onCopyId: handleCopyId,
            speciesLabel, auctionEnabled, isAdmin, categoryKeys: CATEGORY_KEYS,
            onBack: () => setSellStep(0), onNext: handleSellStep0Next, t,
          }}
          step1Props={{
            sellForm, sf, setSellForm, selectedAnimalId,
            speciesCategories, marketplaceEligibleSpecies, speciesLabel,
            breedsForSpecies, breedLabel, classTermsForSpecies, findClassTerm, resolveLabel,
            onBack: () => setSellStep(1), onNext: () => setSellStep(3), t,
          }}
          step2Props={{
            sellForm, sf, marketplaceConditions, resolveLabel,
            onBack: () => setSellStep(2), onNext: () => setSellStep(4), t,
          }}
          step3Props={{
            sellForm, sf, currency: settings.currency, priceHint, formatCurrency,
            geoLocating, onUseMyLocation: useMyLocationForListing,
            onBack: () => setSellStep(3), onReview: () => setSellStep(5), t,
          }}
          step4Props={{
            sellForm, sf, currency: settings.currency, speciesLabel, breedLabel, findClassTerm, resolveLabel,
            genderLabels: GENDER_LABELS, vaxLabels: VAX_LABELS,
            onBack: () => setSellStep(4), onPublish: () => { void runOnce(createListing) }, busy: actionBusy, t,
          }}
          t={t}
        />
      )}

      {/* ════════ ORDERS ════════ */}
      {tab === 'orders' && (
        <OrdersTab
          busy={actionBusy}
          orderRole={orderRole} onOrderRoleChange={handleOrderRoleChange}
          inquiries={inquiries} orders={orders}
          speciesLabel={speciesLabel} formatCurrency={formatCurrency}
          dealPaymentMethod={dealPaymentMethod} onDealPaymentMethodChange={handleDealPaymentMethodChange}
          onConfirmDeal={confirmDeal} onCancelDeal={cancelDeal} t={t}
          onRespondInquiry={respondInquiry} respondingInquiryId={respondingInquiryId}
        />
      )}

      {/* ════════ MESSAGES ════════ */}
      {tab === 'messages' && (
        <MessagesTab
          threads={threads} activeThread={activeThread} onOpenThread={openThread} onCloseThread={() => setActiveThread(null)}
          threadMessages={threadMessages} currentUserId={user?.id}
          messageDraft={messageDraft} onMessageDraftChange={setMessageDraft} onSendMessage={sendMessage} t={t}
        />
      )}

      {/* ════════ FAVORITES ════════ */}
      {tab === 'favorites' && (
        <FavoritesTab
          favorites={favorites} formatCurrency={formatCurrency}
          onViewListing={viewListingFromTab}
          favoriteIds={favoriteIds} onToggleFavorite={toggleFavorite} t={t}
        />
      )}

      {/* ════════ MY LISTINGS ════════ */}
      {tab === 'mine' && (
        <MyListingsTab
          listings={myListings} loading={myLoading} formatCurrency={formatCurrency}
          onView={viewListingFromTab} onLoadViews={loadContactViews} onSave={saveMyListing} onMarkSold={markMyListingSold} onDelete={deleteMyListing}
          onSell={() => goTab('sell')} t={t}
        />
      )}

      {/* ════════ SAVED SEARCHES ════════ */}
      {tab === 'saved' && (
        <SavedSearchesTab
          savedSearches={savedSearches} onApplySearch={applySavedSearch}
          onToggleAlerts={toggleSearchAlerts} onDeleteSearch={deleteSavedSearch} t={t}
        />
      )}

      {/* ════════ MARKET PRICES ════════ */}
      {tab === 'prices' && (
        <PricesTab marketPrices={marketPrices} speciesLabel={speciesLabel} formatCurrency={formatCurrency} t={t} />
      )}

      {/* ════════ ADMIN PANEL ════════ */}
      {tab === 'admin' && isAdmin && (
        <AdminPanel
          adminSubTab={adminSubTab} onSubTabChange={handleAdminSubTabChange}
          listingsProps={{
            adminStats, adminFilter, onAdminFilterChange: handleAdminFilterChange,
            adminListings, speciesLabel, formatCurrency,
            onTitleClick: handleAdminTitleClick,
            onApprove: handleAdminApprove, onToggleHotDeal: handleToggleHotDeal, onToggleFeatured: handleToggleFeatured,
            adminRejectReason, onRejectReasonChange: setAdminRejectReason, onReject: handleAdminReject, t,
          }}
          reportsProps={{
            adminReportFilter, onFilterChange: handleAdminReportFilterChange,
            adminReports, onViewListing: handleAdminReportViewListing,
            adminReportResolution, onResolutionChange: handleAdminResolutionChange,
            onResolve: resolveReport, t,
          }}
          settingsProps={{
            auctionEnabled, onAuctionToggle: handleAdminAuctionToggle,
            monetizationSettings, onToggleSetting: handleToggleSetting, t,
          }}
          plansProps={{
            monetizationPlans, formatCurrency,
            onTogglePlanActive: handleTogglePlanActive, onEditPlan: handleEditPlan, onDeletePlan: handleDeletePlan,
            editingPlan, planForm, onPlanFormChange: setPlanForm,
            onSavePlan: handleSavePlan, onCancelEdit: handleCancelEditPlan, t,
          }}
          revenueProps={{ monetizationDashboard, formatCurrency, t }}
          t={t}
        />
      )}
    </div>
  )
}

export default Marketplace
