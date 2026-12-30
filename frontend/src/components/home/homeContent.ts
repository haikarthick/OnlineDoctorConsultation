import type { PublicHome } from '../../services/api/modules/homePage'

/**
 * What the public home page advertises, in ONE list (home-page-ledger HP-028): each capability names the screen it opens after
 * sign-up and, when it depends on one, the feature switch that must be on. `homeContent.test.ts` checks every route still exists
 * in App.tsx, so the home page can never advertise a screen that is gone. Text lives in home.json (six languages).
 */
export type FeatureFlag = keyof PublicHome['features']
export interface Capability { key: string; route: string; flag?: FeatureFlag }
export type PersonaKey = 'pet' | 'farm' | 'vet' | 'hospital' | 'market' | 'groom'

export const FEATURE_GROUPS: Array<{ key: 'care' | 'farm' | 'practice' | 'network' | 'market'; items: Capability[] }> = [
  { key: 'care', items: [
    { key: 'findVet', route: '/find-doctor' }, { key: 'videoConsult', route: '/consultations' },
    { key: 'prescriptions', route: '/prescriptions' }, { key: 'healthRecords', route: '/medical-records' },
    { key: 'timeline', route: '/animal-timeline' }, { key: 'vaccPassport', route: '/vaccination-passport' },
    { key: 'certificates', route: '/vet-certificates' }, { key: 'nutrition', route: '/nutrition', flag: 'nutrition' },
    { key: 'hospitals', route: '/vet-hospitals' }, { key: 'grooming', route: '/grooming/find', flag: 'grooming' },
    { key: 'reminders', route: '/notifications' }, { key: 'remindersMsg', route: '/notifications', flag: 'messaging' },
  ] },
  { key: 'farm', items: [
    { key: 'farms', route: '/enterprises' }, { key: 'groups', route: '/animal-groups' },
    { key: 'dailyRecords', route: '/farm-records', flag: 'farmRecords' }, { key: 'campaigns', route: '/campaigns' },
    { key: 'herdHealth', route: '/herd-medical' }, { key: 'breeding', route: '/breeding' },
    { key: 'feedStock', route: '/feed-inventory' }, { key: 'alerts', route: '/alerts' },
    { key: 'movement', route: '/movement-log' }, { key: 'locations', route: '/locations' },
    { key: 'trace', route: '/supply-chain' }, { key: 'digitalTwin', route: '/digital-twin' },
    { key: 'devices', route: '/iot-sensors', flag: 'devices' }, { key: 'sustainability', route: '/sustainability', flag: 'methane' },
    { key: 'maps', route: '/geospatial' }, { key: 'finance', route: '/financial' },
    { key: 'reports', route: '/report-builder' }, { key: 'workforce', route: '/workforce' },
  ] },
  { key: 'practice', items: [
    { key: 'schedule', route: '/doctor/manage-schedule' }, { key: 'queue', route: '/doctor/patient-queue' },
    { key: 'rxWrite', route: '/doctor/prescriptions' }, { key: 'certWrite', route: '/doctor/certificates/new' },
    { key: 'earnings', route: '/doctor/earnings', flag: 'paymentsLive' }, { key: 'clinic', route: '/vet-hospitals/manage', flag: 'practice' },
    { key: 'publicPage', route: '/vets', flag: 'publicPages' }, { key: 'reviews', route: '/doctor/reviews' },
  ] },
  { key: 'network', items: [
    { key: 'network', route: '/hospital-networks' }, { key: 'workflow', route: '/hospital-workflow' },
    { key: 'inpatient', route: '/inpatient' }, { key: 'referrals', route: '/referrals' },
    { key: 'consent', route: '/patient-consent' }, { key: 'pharmacy', route: '/pharmacy' },
  ] },
  { key: 'market', items: [
    { key: 'listings', route: '/browse-marketplace' }, { key: 'sell', route: '/marketplace' },
    { key: 'wallet', route: '/wallet', flag: 'paymentsLive' },
  ] },
]

/** Who the home page speaks to; each door opens Register with that role chosen (HP-024). */
export const PERSONAS: Array<{ key: PersonaKey; icon: string; to: string; flag?: FeatureFlag; anchor: string }> = [
  { key: 'pet', icon: '🐾', to: '/register?role=pet_owner', anchor: 'pet-owners' },
  { key: 'farm', icon: '🐄', to: '/register?role=farmer', anchor: 'farms' },
  { key: 'vet', icon: '🩺', to: '/register?role=veterinarian', anchor: 'vets' },
  { key: 'hospital', icon: '🏥', to: '/register?role=corporate_admin', anchor: 'hospitals' },
  { key: 'market', icon: '🛒', to: '/browse-marketplace', anchor: 'buy-sell' },
  { key: 'groom', icon: '✂️', to: '/grooming/find', flag: 'grooming', anchor: 'grooming' },
]

/**
 * The switch each persona bullet and how-it-works step depends on, by its place in the home.json array (domain review
 * 2026-12-29: a bullet must not promise a module that is off). Missing = always true.
 */
export const POINT_FLAGS: Partial<Record<PersonaKey, Array<FeatureFlag | undefined>>> = {
  pet: [undefined, undefined, undefined, undefined, 'nutrition'],
  farm: ['farmRecords'],
  vet: [undefined, undefined, 'publicPages', 'practice'],
}
export const STEP_FLAGS: Partial<Record<PersonaKey, Array<FeatureFlag | undefined>>> = { farm: [undefined, 'farmRecords'] }

/** The numbers the server may send (only those past their minimum arrive), in the order shown. */
export const STAT_ORDER = ['farms', 'vets', 'cities', 'listings', 'sellers'] as const

export const POLICY_LINKS = [
  { key: 'terms', to: '/policies/terms' }, { key: 'privacy', to: '/policies/privacy' },
  { key: 'refund', to: '/policies/refund_policy' }, { key: 'grievance', to: '/policies/grievance_policy' },
  { key: 'disclaimer', to: '/policies/disclaimer' },
] as const

export const SOCIAL_NAMES: Record<string, string> = {
  facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', x: 'X', linkedin: 'LinkedIn', whatsapp: 'WhatsApp',
}

/** Used while the server answer is loading or could not be read: no numbers, no testimonials, optional sections off. */
export const FALLBACK_HOME: PublicHome = {
  brand: { name: 'waytovet', legalName: '', address: '', city: '', state: '', cin: '', gstin: '', email: '', phone: '', website: '', grievanceName: '', grievanceEmail: '', social: {} },
  features: { grooming: false, practice: false, publicPages: false, payments: false, nutrition: false, farmRecords: false, whatsapp: false, sms: false, methane: false, devices: false, messaging: false, paymentsLive: false },
  stats: {}, testimonials: [], directoryMin: 3,
}

/** A capability is shown when it needs no switch or its switch is on. */
export const shown = (features: PublicHome['features'], flag?: FeatureFlag) => !flag || features[flag] === true
