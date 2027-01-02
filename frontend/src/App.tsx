import WithdrawalConfirmHost from './components/treatments/WithdrawalConfirmHost'
import { useSaveLanguage } from './hooks/useSaveLanguage'
import OutboxSender from './components/OutboxSender'
import React, { Suspense, lazy, useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { SettingsProvider } from './context/SettingsContext'
import { MasterDataProvider } from './context/MasterDataContext'
import { PermissionProvider } from './context/PermissionContext'
import { PageLoader, ProtectedRoute, RoleRoute, PublicOnlyRoute } from './components/routing/RouteGuards'
import { PendingFarmInvitations } from './components/enterprise/PendingFarmInvitations'
import { PendingGroomingInvitations } from './components/grooming/PendingGroomingInvitations'
import { PendingWalkInInvites } from './components/hospitalNetwork/PendingWalkInInvites'
import { NotificationBell } from './components/notifications/NotificationBell'
import { OfflineBanner } from './components/OfflineBanner'
import { SocketProvider } from './context/SocketContext'
import { Layout } from './components/Layout'
import FloatingChatWidget from './components/FloatingChatWidget'
import FloatingLanguageSelector from './components/FloatingLanguageSelector'
import PublicBatch from './pages/PublicBatch'
import { PWAPrompt } from './components/PWAPrompt'
import ErrorAutoScroll from './components/ErrorAutoScroll'
// Eagerly loaded public pages (needed at first paint)
import Login from './pages/Login'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import './App.css'
import './styles/modules.css'
import './styles/extracted-inline-styles.css'

// ── Lazy-loaded protected pages ─────────────────────────────
// Registration is a long form, needed only on /register: loaded on demand so the entry chunk stays within its budget.
const Register = lazy(() => import('./pages/Register'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Consultations = lazy(() => import('./pages/Consultations'))
const MedicalRecords = lazy(() => import('./pages/MedicalRecords'))
const Animals = lazy(() => import('./pages/Animals'))
const Settings = lazy(() => import('./pages/Settings'))
const CloseAccount = lazy(() => import('./pages/CloseAccount'))
const AccessEnter = lazy(() => import('./pages/AccessEnter'))
// Pet Owner Module
const FindDoctor = lazy(() => import('./pages/petowner/FindDoctor'))
const BookConsultation = lazy(() => import('./pages/petowner/BookConsultation'))
const VideoConsultation = lazy(() => import('./pages/petowner/VideoConsultation'))
const WriteReview = lazy(() => import('./pages/petowner/WriteReview'))
const VetProfilePage = lazy(() => import('./pages/petowner/VetProfilePage'))
// Doctor Module
const ManageSchedule = lazy(() => import('./pages/doctor/ManageSchedule'))
const ConsultationRoom = lazy(() => import('./pages/doctor/ConsultationRoom'))
const PrescriptionWriter = lazy(() => import('./pages/doctor/PrescriptionWriter'))
const Prescriptions = lazy(() => import('./pages/doctor/Prescriptions'))
const MyReviews = lazy(() => import('./pages/doctor/MyReviews'))
// Admin Module
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'))
const UserManagement = lazy(() => import('./pages/admin/UserManagement'))
const ConsultationManagement = lazy(() => import('./pages/admin/ConsultationManagement'))
const PaymentManagement = lazy(() => import('./pages/admin/PaymentManagement'))
const ReviewModeration = lazy(() => import('./pages/admin/ReviewModeration'))
const SystemSettings = lazy(() => import('./pages/admin/SystemSettings'))
const PrescriptionSettings = lazy(() => import('./pages/admin/PrescriptionSettings'))
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'))
const PermissionManagement = lazy(() => import('./pages/admin/PermissionManagement'))
const MedicalRecordManagement = lazy(() => import('./pages/admin/MedicalRecordManagement'))
const ComplianceDashboardAdmin = lazy(() => import('./pages/admin/ComplianceDashboard'))
const HolidayManagementAdmin = lazy(() => import('./pages/admin/HolidayManagement'))
const LegalPoliciesAdmin = lazy(() => import('./pages/admin/LegalPolicies'))
const CommissionSettingsAdmin = lazy(() => import('./pages/admin/CommissionSettings'))
const SettlementsAdmin = lazy(() => import('./pages/admin/Settlements'))
const PayablesAdmin = lazy(() => import('./pages/admin/Payables'))
const FinanceReportsAdmin = lazy(() => import('./pages/admin/FinanceReports'))
// Payment module
const PolicyPage = lazy(() => import('./pages/PolicyPage'))
const NetworkPublicProfile = lazy(() => import('./pages/NetworkPublicProfile'))
const PaymentsHistory = lazy(() => import('./pages/PaymentsHistory'))
const Referrals = lazy(() => import('./pages/Referrals'))
const PendingPolicyModal = lazy(() => import('./components/PendingPolicyModal'))
// Enterprise Module
const EnterpriseManagement = lazy(() => import('./pages/EnterpriseManagement'))
const AnimalGroups = lazy(() => import('./pages/AnimalGroups'))
const FarmRecords = lazy(() => import('./pages/FarmRecords'))
const JoinFarm = lazy(() => import('./pages/JoinFarm'))
const SmsSettings = lazy(() => import('./pages/admin/SmsSettings'))
// Animal nutrition (docs/NUTRITION_PLAN.md)
const Nutrition = lazy(() => import('./pages/nutrition/Nutrition'))
const NutritionAdmin = lazy(() => import('./pages/admin/NutritionAdmin'))
const FarmAdviceAdmin = lazy(() => import('./pages/admin/FarmAdviceAdmin'))
// The public home is lazy so its code and styles are not loaded into every signed-in screen (home-page-ledger HP-021).
const Home = lazy(() => import('./pages/Home'))
const HomePageAdmin = lazy(() => import('./pages/admin/HomePageAdmin'))
const NotFound = lazy(() => import('./pages/NotFound'))
// Learn (docs/LEARN_PLAN.md): free to read; signed-in readers keep the app's own menu around it.
const LearnHome = lazy(() => import('./pages/learn/LearnHome'))
const LearnPost = lazy(() => import('./pages/learn/LearnPost'))
const LearnSaved = lazy(() => import('./pages/learn/LearnSaved'))
const LearnDesk = lazy(() => import('./pages/learn/LearnDesk'))
const LearnEditor = lazy(() => import('./pages/learn/LearnEditor'))
const LearnAdmin = lazy(() => import('./pages/admin/LearnAdmin'))

/** A Learn page: inside the app shell when signed in, on its own (with the Learn top bar) for a visitor. */
function LearnFrame({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuth()
  if (loading) return <PageLoader />
  return isAuthenticated ? <AppLayout>{children}</AppLayout> : <>{children}</>
}

/** An address the app has no page for: say so (inside the app shell when signed in), never redirect silently. */
function NotFoundRoute() {
  const { isAuthenticated, loading } = useAuth()
  if (loading) return <PageLoader />
  return isAuthenticated ? <AppLayout><NotFound /></AppLayout> : <NotFound />
}
const LocationManagement = lazy(() => import('./pages/LocationManagement'))
const MovementLog = lazy(() => import('./pages/MovementLog'))
const TreatmentCampaigns = lazy(() => import('./pages/TreatmentCampaigns'))
const HerdMedicalManagement = lazy(() => import('./pages/HerdMedicalManagement'))
// Advanced Modules
const HealthAnalytics = lazy(() => import('./pages/HealthAnalytics'))
const BreedingManager = lazy(() => import('./pages/BreedingManager'))
const FeedInventory = lazy(() => import('./pages/FeedInventory'))
const ComplianceDocs = lazy(() => import('./pages/ComplianceDocs'))
const FinancialAnalytics = lazy(() => import('./pages/FinancialAnalytics'))
const AlertCenter = lazy(() => import('./pages/AlertCenter'))
// Innovation Modules
const DiseasePrediction = lazy(() => import('./pages/DiseasePrediction'))
const GenomicLineage = lazy(() => import('./pages/GenomicLineage'))
const IoTSensors = lazy(() => import('./pages/IoTSensors'))
const SupplyChain = lazy(() => import('./pages/SupplyChain'))
const Workforce = lazy(() => import('./pages/Workforce'))
const ReportBuilder = lazy(() => import('./pages/ReportBuilder'))
// Intelligence Modules
const AICopilot = lazy(() => import('./pages/AICopilot'))
const DigitalTwin = lazy(() => import('./pages/DigitalTwin'))
const Marketplace = lazy(() => import('./pages/Marketplace'))
const PublicMarketplace = lazy(() => import('./pages/PublicMarketplace'))
const PublicVetPage = lazy(() => import('./pages/public/PublicVetPage'))
const PublicClinicPage = lazy(() => import('./pages/public/PublicClinicPage'))
const VetDirectory = lazy(() => import('./pages/public/VetDirectory'))
const VerifyCertificate = lazy(() => import('./pages/public/VerifyCertificate'))
const Sustainability = lazy(() => import('./pages/Sustainability'))
const WellnessPortal = lazy(() => import('./pages/WellnessPortal'))
const GeospatialAnalytics = lazy(() => import('./pages/GeospatialAnalytics'))
// Vet Hospital Module
const VetHospitals = lazy(() => import('./pages/VetHospitals'))
const VetHospitalProfile = lazy(() => import('./pages/VetHospitalProfile'))
const VetHospitalManage = lazy(() => import('./pages/VetHospitalManage'))
const VetHospitalAdmin = lazy(() => import('./pages/admin/VetHospitalAdmin'))
const HospitalBooking = lazy(() => import('./pages/HospitalBooking'))
const AcceptInvite = lazy(() => import('./pages/AcceptInvite'))
const WalletPage = lazy(() => import('./pages/Wallet'))
const CancellationDashboard = lazy(() => import('./pages/admin/CancellationDashboard'))
const HospitalWorkflow = lazy(() => import('./pages/HospitalWorkflow'))
const InpatientManagement = lazy(() => import('./pages/InpatientManagement'))
const StaffSettingsAdmin = lazy(() => import('./pages/admin/StaffSettings'))
const AnimalTimeline = lazy(() => import('./pages/AnimalTimeline'))
const VaccinationPassport = lazy(() => import('./pages/VaccinationPassport'))
const VaccineProtocolAdmin = lazy(() => import('./pages/admin/VaccineProtocolAdmin'))
const MasterDataManagement = lazy(() => import('./pages/admin/MasterDataManagement'))
const VetCertificates = lazy(() => import('./pages/VetCertificates'))
const CertificateWriter = lazy(() => import('./pages/doctor/CertificateWriter'))
const VetEarnings = lazy(() => import('./pages/doctor/VetEarnings'))
const CertificateSettings = lazy(() => import('./pages/admin/CertificateSettings'))
// Hospital Network & Patient Consent
const HospitalNetworks = React.lazy(() => import('./pages/hospitalnetwork/HospitalNetworks'))
const PatientConsent = React.lazy(() => import('./pages/petowner/PatientConsent'))
const NetworkSubscriptions = React.lazy(() => import('./pages/admin/NetworkSubscriptions'))
const DisputeManagement = React.lazy(() => import('./pages/admin/DisputeManagement'))
const AcceptHospitalInvite = React.lazy(() => import('./pages/AcceptHospitalInvite'))
const AcceptWalkInInvite = React.lazy(() => import('./pages/AcceptWalkInInvite'))
const NetworkMemberships = React.lazy(() => import('./pages/petowner/NetworkMemberships'))
// Pharmacy
const PharmacyDashboard = React.lazy(() => import('./pages/pharmacy/PharmacyDashboard'))

// Grooming & Spa
const GroomingProvider = React.lazy(() => import('./pages/grooming/GroomingProvider'))
const GroomingProvidersAdmin = React.lazy(() => import('./pages/admin/GroomingProvidersAdmin'))
const FindGrooming = React.lazy(() => import('./pages/grooming/FindGrooming'))
const GroomingProviderPublic = React.lazy(() => import('./pages/grooming/GroomingProviderPublic'))
const BookGrooming = React.lazy(() => import('./pages/grooming/BookGrooming'))
const MyGroomingOrders = React.lazy(() => import('./pages/grooming/MyGroomingOrders'))
const GroomingOrdersBoard = React.lazy(() => import('./pages/grooming/GroomingOrdersBoard'))
const GroomingSchedule = React.lazy(() => import('./pages/grooming/GroomingSchedule'))
const GroomingOrderDetail = React.lazy(() => import('./pages/grooming/GroomingOrderDetail'))
const GroomingEarnings = React.lazy(() => import('./pages/grooming/GroomingEarnings'))
const GroomingPassport = React.lazy(() => import('./pages/grooming/GroomingPassport'))
const Notifications = React.lazy(() => import('./pages/Notifications'))

/** Layout wrapper that injects react-router navigation */
function AppLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()

  const handleNavigate = (path: string) => {
    navigate(path)
  }

  return (
    <Layout currentPath={location.pathname} onNavigate={handleNavigate}>
      <ErrorAutoScroll />
      <WithdrawalConfirmHost />
      <OutboxSender />
      <Suspense fallback={null}>
        <PendingPolicyModal />
      </Suspense>
      <div className="layout-content">
        <div className="notification-bar"><NotificationBell /></div>
        <OfflineBanner />
        <PendingFarmInvitations />
        <PendingGroomingInvitations />
        <PendingWalkInInvites />
        {children}
      </div>
    </Layout>
  )
}

/** Helper: wraps a page that needs onNavigate + route params */
function RoutedPage({ Component, paramKey }: { Component: React.FC<any>, paramKey?: string }) {
  const navigate = useNavigate()
  const params = useParams()
  const props: any = { onNavigate: (path: string) => navigate(path) }
  if (paramKey && params[paramKey]) {
    props[paramKey] = params[paramKey]
  }
  return <Component {...props} />
}

function AppRoutes() {
  const navigate = useNavigate()
  const { user } = useAuth()
  useSaveLanguage(user?.id)
  const { t } = useTranslation()
  const [maintenanceMode, setMaintenanceMode] = useState(false)
  const [maintenanceMessage, setMaintenanceMessage] = useState('')
  const [maintenanceDismissed, setMaintenanceDismissed] = useState(false)

  useEffect(() => {
    fetch('/api/v1/settings/public').then(r => r.json()).then(data => {
      const s: Record<string, string> = {}
      if (Array.isArray(data.data)) {
        data.data.forEach((row: any) => { s[row.key] = row.value })
      } else if (data.data && typeof data.data === 'object') {
        Object.assign(s, data.data)
      }
      if (String(s['maintenance.enabled'] || '').trim().toLowerCase() === 'true') {
        setMaintenanceMode(true)
        setMaintenanceMessage(String(s['maintenance.message'] || '').trim()) // I1: empty means the translated sentence below
      } else {
        setMaintenanceMode(false)
      }
    }).catch(() => {})
  }, [])

  return (
    <>
      {maintenanceMode && !maintenanceDismissed && user && user.role !== 'admin' && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9998,
          background: '#fef3c7', borderBottom: '2px solid #f59e0b',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '10px 20px', gap: 12
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 18 }}>🔧</span>
            <span style={{ fontSize: 14, color: '#92400e', fontWeight: 500 }}>
              {maintenanceMessage || t('systemSettings.maintenanceActive')}
            </span>
          </div>
          <button
            onClick={() => setMaintenanceDismissed(true)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 18, color: '#92400e', lineHeight: 1 }}
          >✕</button>
        </div>
      )}
      {maintenanceMode && user?.role === 'admin' && !maintenanceDismissed && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9998,
          background: '#fef9c3', borderBottom: '2px solid #eab308',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '8px 20px'
        }}>
          <span style={{ fontSize: 13, color: '#713f12' }}>⚠️ {t('systemSettings.maintenanceAdminBypass')}</span>
          <button onClick={() => setMaintenanceDismissed(true)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, color: '#713f12' }}>✕</button>
        </div>
      )}
    <Suspense fallback={<PageLoader />}>
    <Routes>
      {/* Public pages */}
      {/* The tab an admin opens for view as / act as: takes the handed-over token, then opens the person's home (EN-16) */}
      <Route path="/access/enter" element={<AccessEnter />} />
      <Route path="/" element={
        <PublicOnlyRoute>
          <Home />
        </PublicOnlyRoute>
      } />
      <Route path="/login" element={
        <PublicOnlyRoute>
          <Login onSwitchToRegister={() => navigate('/register')} onGoHome={() => navigate('/')} onForgotPassword={() => navigate('/forgot-password')} />
        </PublicOnlyRoute>
      } />
      <Route path="/register" element={
        <PublicOnlyRoute>
          <Register onSwitchToLogin={() => navigate('/login')} onGoHome={() => navigate('/')} />
        </PublicOnlyRoute>
      } />
      <Route path="/forgot-password" element={
        <PublicOnlyRoute>
          <ForgotPassword onGoToLogin={() => navigate('/login')} />
        </PublicOnlyRoute>
      } />
      <Route path="/reset-password" element={
        <ResetPassword onGoToLogin={() => navigate('/login')} />
      } />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route path="/join-farm" element={<JoinFarm />} />
      <Route path="/browse-marketplace" element={<PublicMarketplace />} />
      <Route path="/vet/:slug" element={<PublicVetPage />} />
      <Route path="/clinic/:slug" element={<PublicClinicPage />} />
      <Route path="/vets" element={<VetDirectory />} />
      <Route path="/verify" element={<VerifyCertificate />} />
      <Route path="/verify/:number" element={<VerifyCertificate />} />
      <Route path="/policies/:docType" element={<PolicyPage />} />
      <Route path="/b/:code" element={<PublicBatch />} />
      <Route path="/network/:id" element={<NetworkPublicProfile />} />
      <Route path="/learn" element={<LearnFrame><LearnHome /></LearnFrame>} />
      <Route path="/learn/search" element={<LearnFrame><LearnHome mode="search" /></LearnFrame>} />
      <Route path="/learn/archive" element={<LearnFrame><LearnHome mode="archive" /></LearnFrame>} />
      <Route path="/learn/category/:slug" element={<LearnFrame><LearnHome mode="category" /></LearnFrame>} />
      <Route path="/learn/animals/:species" element={<LearnFrame><LearnHome mode="animal" /></LearnFrame>} />
      <Route path="/learn/saved" element={<ProtectedRoute><AppLayout><LearnSaved /></AppLayout></ProtectedRoute>} />
      <Route path="/learn/desk" element={<ProtectedRoute><AppLayout><LearnDesk /></AppLayout></ProtectedRoute>} />
      <Route path="/learn/desk/:id" element={<ProtectedRoute><AppLayout><LearnEditor /></AppLayout></ProtectedRoute>} />
      <Route path="/learn/:slug" element={<LearnFrame><LearnPost /></LearnFrame>} />

      {/* Protected pages (inside AppLayout) */}
      <Route path="/dashboard" element={<ProtectedRoute><AppLayout><Dashboard /></AppLayout></ProtectedRoute>} />
      <Route path="/consultations" element={<RoleRoute path="/consultations"><AppLayout><Consultations /></AppLayout></RoleRoute>} />
      <Route path="/medical-records" element={<RoleRoute path="/medical-records"><AppLayout><MedicalRecords /></AppLayout></RoleRoute>} />
      <Route path="/animals" element={<RoleRoute path="/animals"><AppLayout><Animals /></AppLayout></RoleRoute>} />
      <Route path="/animal-timeline" element={<RoleRoute path="/animal-timeline"><AppLayout><AnimalTimeline /></AppLayout></RoleRoute>} />
      <Route path="/nutrition" element={<RoleRoute path="/nutrition"><AppLayout><Nutrition /></AppLayout></RoleRoute>} />
      <Route path="/vaccination-passport" element={<RoleRoute path="/vaccination-passport"><AppLayout><RoutedPage Component={VaccinationPassport} /></AppLayout></RoleRoute>} />
      <Route path="/vet-certificates" element={<RoleRoute path="/vet-certificates"><AppLayout><RoutedPage Component={VetCertificates} /></AppLayout></RoleRoute>} />
      <Route path="/doctor/certificates/new" element={<RoleRoute path="/doctor/certificates/new"><AppLayout><RoutedPage Component={CertificateWriter} /></AppLayout></RoleRoute>} />
      <Route path="/doctor/earnings" element={<RoleRoute path="/doctor/earnings"><AppLayout><VetEarnings /></AppLayout></RoleRoute>} />
      <Route path="/settings" element={<RoleRoute path="/settings"><AppLayout><Settings /></AppLayout></RoleRoute>} />
      <Route path="/settings/close-account" element={<RoleRoute path="/settings/close-account"><AppLayout><CloseAccount /></AppLayout></RoleRoute>} />

      {/* ── Pet Owner Module ── */}
      <Route path="/find-doctor" element={<RoleRoute path="/find-doctor"><AppLayout><RoutedPage Component={FindDoctor} /></AppLayout></RoleRoute>} />
      <Route path="/book-consultation" element={<RoleRoute path="/book-consultation"><AppLayout><RoutedPage Component={BookConsultation} /></AppLayout></RoleRoute>} />
      <Route path="/my-bookings" element={<Navigate to="/consultations" replace />} />
      <Route path="/notifications" element={<ProtectedRoute><AppLayout><Notifications /></AppLayout></ProtectedRoute>} />
      <Route path="/payments" element={<ProtectedRoute><AppLayout><PaymentsHistory /></AppLayout></ProtectedRoute>} />
      <Route path="/referrals" element={<ProtectedRoute><AppLayout><RoutedPage Component={Referrals} /></AppLayout></ProtectedRoute>} />
      <Route path="/video-consultation/:consultationId" element={<ProtectedRoute><AppLayout><RoutedPage Component={VideoConsultation} paramKey="consultationId" /></AppLayout></ProtectedRoute>} />
      <Route path="/write-review" element={<RoleRoute path="/write-review"><AppLayout><RoutedPage Component={WriteReview} /></AppLayout></RoleRoute>} />
      <Route path="/vet-profile/:userId" element={<ProtectedRoute><AppLayout><RoutedPage Component={VetProfilePage} paramKey="userId" /></AppLayout></ProtectedRoute>} />

      {/* ── Enterprise Module ── */}
      <Route path="/enterprises" element={<RoleRoute path="/enterprises"><AppLayout><EnterpriseManagement /></AppLayout></RoleRoute>} />
      <Route path="/farm-records" element={<RoleRoute path="/farm-records"><AppLayout><FarmRecords /></AppLayout></RoleRoute>} />
      <Route path="/animal-groups" element={<RoleRoute path="/animal-groups"><AppLayout><AnimalGroups /></AppLayout></RoleRoute>} />
      <Route path="/locations" element={<RoleRoute path="/locations"><AppLayout><LocationManagement /></AppLayout></RoleRoute>} />
      <Route path="/movement-log" element={<RoleRoute path="/movement-log"><AppLayout><MovementLog /></AppLayout></RoleRoute>} />
      <Route path="/campaigns" element={<RoleRoute path="/campaigns"><AppLayout><TreatmentCampaigns /></AppLayout></RoleRoute>} />
      <Route path="/herd-medical" element={<RoleRoute path="/herd-medical"><AppLayout><HerdMedicalManagement /></AppLayout></RoleRoute>} />

      {/* ── Advanced Modules ── */}
      <Route path="/health-analytics" element={<RoleRoute path="/health-analytics"><AppLayout><HealthAnalytics /></AppLayout></RoleRoute>} />
      <Route path="/breeding" element={<RoleRoute path="/breeding"><AppLayout><BreedingManager /></AppLayout></RoleRoute>} />
      <Route path="/feed-inventory" element={<RoleRoute path="/feed-inventory"><AppLayout><FeedInventory /></AppLayout></RoleRoute>} />
      <Route path="/compliance" element={<RoleRoute path="/compliance"><AppLayout><ComplianceDocs /></AppLayout></RoleRoute>} />
      <Route path="/financial" element={<RoleRoute path="/financial"><AppLayout><FinancialAnalytics /></AppLayout></RoleRoute>} />
      <Route path="/alerts" element={<RoleRoute path="/alerts"><AppLayout><AlertCenter /></AppLayout></RoleRoute>} />

      {/* ── Innovation Modules ── */}
      <Route path="/disease-prediction" element={<RoleRoute path="/disease-prediction"><AppLayout><DiseasePrediction /></AppLayout></RoleRoute>} />
      <Route path="/genomic-lineage" element={<RoleRoute path="/genomic-lineage"><AppLayout><GenomicLineage /></AppLayout></RoleRoute>} />
      <Route path="/iot-sensors" element={<RoleRoute path="/iot-sensors"><AppLayout><IoTSensors /></AppLayout></RoleRoute>} />
      <Route path="/supply-chain" element={<RoleRoute path="/supply-chain"><AppLayout><SupplyChain /></AppLayout></RoleRoute>} />
      <Route path="/workforce" element={<RoleRoute path="/workforce"><AppLayout><Workforce /></AppLayout></RoleRoute>} />
      <Route path="/report-builder" element={<RoleRoute path="/report-builder"><AppLayout><ReportBuilder /></AppLayout></RoleRoute>} />

      {/* ── Intelligence Modules ── */}
      <Route path="/ai-copilot" element={<RoleRoute path="/ai-copilot"><AppLayout><AICopilot /></AppLayout></RoleRoute>} />
      <Route path="/digital-twin" element={<RoleRoute path="/digital-twin"><AppLayout><DigitalTwin /></AppLayout></RoleRoute>} />
      <Route path="/marketplace" element={<RoleRoute path="/marketplace"><AppLayout><Marketplace /></AppLayout></RoleRoute>} />
      <Route path="/sustainability" element={<RoleRoute path="/sustainability"><AppLayout><Sustainability /></AppLayout></RoleRoute>} />
      <Route path="/wellness" element={<RoleRoute path="/wellness"><AppLayout><WellnessPortal /></AppLayout></RoleRoute>} />
      <Route path="/geospatial" element={<RoleRoute path="/geospatial"><AppLayout><GeospatialAnalytics /></AppLayout></RoleRoute>} />

      {/* ── Vet Hospital Module ── */}
      <Route path="/vet-hospitals" element={<RoleRoute path="/vet-hospitals"><AppLayout><VetHospitals /></AppLayout></RoleRoute>} />
      <Route path="/vet-hospitals/manage" element={<RoleRoute path="/vet-hospitals/manage"><AppLayout><VetHospitalManage /></AppLayout></RoleRoute>} />
      <Route path="/vet-hospitals/:id" element={<ProtectedRoute><AppLayout><VetHospitalProfile /></AppLayout></ProtectedRoute>} />
      <Route path="/vet-hospitals/:id/book" element={<ProtectedRoute><AppLayout><HospitalBooking /></AppLayout></ProtectedRoute>} />
      <Route path="/admin/vet-hospitals" element={<RoleRoute path="/admin/vet-hospitals"><AppLayout><VetHospitalAdmin /></AppLayout></RoleRoute>} />

      {/* ── Wallet ── */}
      <Route path="/wallet" element={<RoleRoute path="/wallet"><AppLayout><RoutedPage Component={WalletPage} /></AppLayout></RoleRoute>} />

      {/* ── Doctor/Vet Module ── */}
      <Route path="/doctor/dashboard" element={<Navigate to="/dashboard" replace />} />
      <Route path="/doctor/manage-schedule" element={<RoleRoute path="/doctor/manage-schedule"><AppLayout><RoutedPage Component={ManageSchedule} /></AppLayout></RoleRoute>} />
      <Route path="/doctor/patient-queue" element={<Navigate to="/consultations" replace />} />
      <Route path="/doctor/consultation-room/:consultationId" element={<ProtectedRoute><AppLayout><RoutedPage Component={ConsultationRoom} paramKey="consultationId" /></AppLayout></ProtectedRoute>} />
      <Route path="/doctor/prescriptions/new" element={<RoleRoute path="/doctor/prescriptions/new"><AppLayout><RoutedPage Component={PrescriptionWriter} /></AppLayout></RoleRoute>} />
      <Route path="/doctor/prescriptions" element={<RoleRoute path="/doctor/prescriptions"><AppLayout><RoutedPage Component={Prescriptions} /></AppLayout></RoleRoute>} />
      <Route path="/prescriptions" element={<RoleRoute path="/prescriptions"><AppLayout><RoutedPage Component={Prescriptions} /></AppLayout></RoleRoute>} />
      <Route path="/doctor/reviews" element={<RoleRoute path="/doctor/reviews"><AppLayout><RoutedPage Component={MyReviews} /></AppLayout></RoleRoute>} />

      {/* ── Admin Module ── */}
      <Route path="/admin/dashboard" element={<RoleRoute path="/admin/dashboard"><AppLayout><RoutedPage Component={AdminDashboard} /></AppLayout></RoleRoute>} />
      <Route path="/admin/users" element={<RoleRoute path="/admin/users"><AppLayout><RoutedPage Component={UserManagement} /></AppLayout></RoleRoute>} />
      <Route path="/admin/consultations" element={<RoleRoute path="/admin/consultations"><AppLayout><RoutedPage Component={ConsultationManagement} /></AppLayout></RoleRoute>} />
      <Route path="/admin/payments" element={<RoleRoute path="/admin/payments"><AppLayout><RoutedPage Component={PaymentManagement} /></AppLayout></RoleRoute>} />
      <Route path="/admin/reviews" element={<RoleRoute path="/admin/reviews"><AppLayout><RoutedPage Component={ReviewModeration} /></AppLayout></RoleRoute>} />
      <Route path="/admin/sms-settings" element={<RoleRoute path="/admin/sms-settings"><AppLayout><SmsSettings /></AppLayout></RoleRoute>} />
      <Route path="/admin/settings" element={<RoleRoute path="/admin/settings"><AppLayout><RoutedPage Component={SystemSettings} /></AppLayout></RoleRoute>} />
      <Route path="/admin/prescription-settings" element={<RoleRoute path="/admin/prescription-settings"><AppLayout><RoutedPage Component={PrescriptionSettings} /></AppLayout></RoleRoute>} />
      <Route path="/admin/audit-logs" element={<RoleRoute path="/admin/audit-logs"><AppLayout><RoutedPage Component={AuditLogs} /></AppLayout></RoleRoute>} />
      <Route path="/admin/permissions" element={<RoleRoute path="/admin/permissions"><AppLayout><RoutedPage Component={PermissionManagement} /></AppLayout></RoleRoute>} />
      <Route path="/admin/medical-records" element={<RoleRoute path="/admin/medical-records"><AppLayout><RoutedPage Component={MedicalRecordManagement} /></AppLayout></RoleRoute>} />
      <Route path="/admin/compliance" element={<RoleRoute path="/admin/compliance"><AppLayout><RoutedPage Component={ComplianceDashboardAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/cancellation-dashboard" element={<RoleRoute path="/admin/cancellation-dashboard"><AppLayout><RoutedPage Component={CancellationDashboard} /></AppLayout></RoleRoute>} />
      <Route path="/admin/staff-settings" element={<RoleRoute path="/admin/staff-settings"><AppLayout><RoutedPage Component={StaffSettingsAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/holidays" element={<RoleRoute path="/admin/holidays"><AppLayout><RoutedPage Component={HolidayManagementAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/legal-policies" element={<RoleRoute path="/admin/legal-policies"><AppLayout><RoutedPage Component={LegalPoliciesAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/commission-settings" element={<RoleRoute path="/admin/commission-settings"><AppLayout><RoutedPage Component={CommissionSettingsAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/settlements" element={<RoleRoute path="/admin/settlements"><AppLayout><RoutedPage Component={SettlementsAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/payables" element={<RoleRoute path="/admin/payables"><AppLayout><RoutedPage Component={PayablesAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/finance-reports" element={<RoleRoute path="/admin/finance-reports"><AppLayout><RoutedPage Component={FinanceReportsAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/vaccine-protocols" element={<RoleRoute path="/admin/vaccine-protocols"><AppLayout><RoutedPage Component={VaccineProtocolAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/master-data" element={<RoleRoute path="/admin/master-data"><AppLayout><RoutedPage Component={MasterDataManagement} /></AppLayout></RoleRoute>} />
      <Route path="/admin/nutrition" element={<RoleRoute path="/admin/nutrition"><AppLayout><NutritionAdmin /></AppLayout></RoleRoute>} />
      <Route path="/admin/farm-advice" element={<RoleRoute path="/admin/farm-advice"><AppLayout><FarmAdviceAdmin /></AppLayout></RoleRoute>} />
      <Route path="/admin/learn" element={<RoleRoute path="/admin/learn"><AppLayout><RoutedPage Component={LearnAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/home-page" element={<RoleRoute path="/admin/home-page"><AppLayout><RoutedPage Component={HomePageAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/admin/certificate-settings" element={<RoleRoute path="/admin/certificate-settings"><AppLayout><RoutedPage Component={CertificateSettings} /></AppLayout></RoleRoute>} />

      {/* ── Hospital Workflow Module ── */}
      <Route path="/hospital-workflow" element={<RoleRoute path="/hospital-workflow"><AppLayout><HospitalWorkflow /></AppLayout></RoleRoute>} />
      <Route path="/inpatient" element={<RoleRoute path="/inpatient"><AppLayout><InpatientManagement /></AppLayout></RoleRoute>} />

      {/* ── Hospital Network Module ── */}
      <Route path="/hospital-networks" element={<RoleRoute path="/hospital-networks"><AppLayout><HospitalNetworks /></AppLayout></RoleRoute>} />
      <Route path="/admin/network-subscriptions" element={<RoleRoute path="/admin/network-subscriptions"><AppLayout><NetworkSubscriptions /></AppLayout></RoleRoute>} />
      <Route path="/admin/disputes" element={<RoleRoute path="/admin/disputes"><AppLayout><RoutedPage Component={DisputeManagement} /></AppLayout></RoleRoute>} />
      <Route path="/accept-hospital-invite" element={<AcceptHospitalInvite />} />
      {/* Alias: staff-invites endpoint sends this URL - must match /accept-hospital-invite behaviour */}
      <Route path="/accept-staff-invite" element={<AcceptHospitalInvite />} />
      <Route path="/accept-walkin-invite" element={<AcceptWalkInInvite />} />

      {/* ── Patient Consent Module ── */}
      <Route path="/patient-consent" element={<RoleRoute path="/patient-consent"><AppLayout><PatientConsent /></AppLayout></RoleRoute>} />

      {/* ── Network Memberships Module ── */}
      <Route path="/network-memberships" element={<RoleRoute path="/network-memberships"><AppLayout><NetworkMemberships /></AppLayout></RoleRoute>} />

      {/* ── Pharmacy Module ── */}
      <Route path="/pharmacy" element={<RoleRoute path="/pharmacy"><AppLayout><PharmacyDashboard /></AppLayout></RoleRoute>} />

      {/* ── Grooming & Spa Module ── */}
      <Route path="/grooming/provider" element={<RoleRoute path="/grooming/provider"><AppLayout><RoutedPage Component={GroomingProvider} /></AppLayout></RoleRoute>} />
      <Route path="/admin/grooming-providers" element={<RoleRoute path="/admin/grooming-providers"><AppLayout><RoutedPage Component={GroomingProvidersAdmin} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/find" element={<RoleRoute path="/grooming/find"><AppLayout><RoutedPage Component={FindGrooming} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/provider/:id" element={<RoleRoute path="/grooming/provider/:id"><AppLayout><RoutedPage Component={GroomingProviderPublic} paramKey="id" /></AppLayout></RoleRoute>} />
      <Route path="/grooming/book" element={<RoleRoute path="/grooming/book"><AppLayout><RoutedPage Component={BookGrooming} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/my-orders" element={<RoleRoute path="/grooming/my-orders"><AppLayout><RoutedPage Component={MyGroomingOrders} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/orders" element={<RoleRoute path="/grooming/orders"><AppLayout><RoutedPage Component={GroomingOrdersBoard} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/schedule" element={<RoleRoute path="/grooming/schedule"><AppLayout><RoutedPage Component={GroomingSchedule} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/order/:id" element={<RoleRoute path="/grooming/order/:id"><AppLayout><RoutedPage Component={GroomingOrderDetail} paramKey="id" /></AppLayout></RoleRoute>} />
      <Route path="/grooming/earnings" element={<RoleRoute path="/grooming/earnings"><AppLayout><RoutedPage Component={GroomingEarnings} /></AppLayout></RoleRoute>} />
      <Route path="/grooming/passport/:animalId" element={<RoleRoute path="/grooming/passport/:animalId"><AppLayout><RoutedPage Component={GroomingPassport} paramKey="animalId" /></AppLayout></RoleRoute>} />

      {/* Catch-all → home */}
      <Route path="*" element={<NotFoundRoute />} />
    </Routes>
    </Suspense>
    </>
  )
}

function App() {
  return (
    <BrowserRouter>
      <SettingsProvider>
        <MasterDataProvider>
          <AuthProvider>
            <PermissionProvider>
              <SocketProvider>
                <AppRoutes />
                <FloatingChatWidget />
                <FloatingLanguageSelector />
                <PWAPrompt />
              </SocketProvider>
            </PermissionProvider>
          </AuthProvider>
        </MasterDataProvider>
      </SettingsProvider>
    </BrowserRouter>
  )
}

export default App
