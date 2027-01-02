import database from '../utils/database';
import { ValidationError } from '../utils/errors';

/**
 * Protected wildlife (owner decision 2026-12-30, HP-035: "align according to the govt rules"). India's Wild Life
 * (Protection) Act 1972, as amended in 2022, forbids keeping, breeding or trading native wild animals listed in its
 * Schedules I and II (Indian peafowl, Indian star tortoise, native parakeets and mynas, wild deer). A species or breed
 * with `legal_hold` set in master data is such an animal: nobody may add it as their own pet or farm animal, list it
 * for sale, or start a farm group of it, and an admin cannot switch it back on. A vet or hospital may still record one
 * they are treating (a rescued or injured bird is lawful care), so the hospital patient paths do not call this.
 */
export const WILDLIFE_MESSAGE =
  "This animal is protected wildlife under India's Wild Life (Protection) Act, so it cannot be kept as a pet or farm animal or offered for sale here. If you have found an injured or orphaned one, do not keep or release it yourself: a vet can give first aid, and your state forest department (range office) will take it into care.";

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const norm = (v: string) => v.toLowerCase().replace(/[\s_-]+/g, ' ').trim();

const PEAFOWL = 'Indian and green peafowl, Schedule I of the Wild Life (Protection) Act 1972 as amended in 2022';
const MYNA = 'native Indian mynas, protected under the Wild Life (Protection) Act 1972';
const PARAKEET = 'native Indian parakeet, Schedule II of the Wild Life (Protection) Act 1972 as amended in 2022';
const DEER = 'native wild deer and antelope, protected under the Wild Life (Protection) Act 1972';
const TORTOISE = 'Indian star tortoise, Schedule I of the Wild Life (Protection) Act 1972 as amended in 2022';
const GECKO = 'Tokay gecko, protected under the Wild Life (Protection) Act 1972 (and CITES Appendix II)';
const MUNIA = 'native Indian munias and avadavats, protected under the Wild Life (Protection) Act 1972';
const SNAKE = 'native Indian snake, protected under the Wild Life (Protection) Act 1972';
/**
 * The other names people type for a held animal (domain review 2026-12-30, A2): the Indian pet-trade name, the
 * colour form and the word in each app language. Matched against the whole species or breed text, never a part of
 * it, so "Peacock cichlid" (an aquarium fish) stays allowed while "Indian Ringneck" or "mor" does not.
 */
export const BUILT_IN_OTHER_NAMES: Record<string, string> = Object.fromEntries(([
  [PEAFOWL, ['peacock', 'peafowl', 'peahen', 'peachick', 'indian peafowl', 'green peafowl', 'white peacock', 'white peafowl', 'mor', 'mayil',
    'nemali', 'navilu', 'मोर', 'மயில்', 'నెమలి', 'ನವಿಲು', 'മയിൽ']],
  [MYNA, ['mynah', 'myna', 'maina', 'hill myna', 'hill mynah', 'common myna', 'bank myna', 'pahari maina', 'मैना', 'மைனா', 'మైనా', 'ಮೈನಾ', 'മൈന']],
  [PARAKEET, ['indian ringneck', 'ringneck', 'ringneck parakeet', 'ring necked parakeet', 'rose ringed parakeet', 'alexandrine', 'alexandrine parakeet',
    'plum headed parakeet', 'blossom headed parakeet', 'moustached parakeet', 'red breasted parakeet', 'tota parrot', 'raw parrot']],
  [DEER, ['deer', 'chital', 'spotted deer', 'sambar', 'sambar deer', 'barking deer', 'kakar', 'muntjac', 'hog deer', 'swamp deer', 'barasingha',
    'blackbuck', 'chinkara', 'nilgai', 'mouse deer', 'हिरण', 'மான்', 'జింక', 'ಜಿಂಕೆ', 'മാൻ']],
  [TORTOISE, ['indian star tortoise', 'star tortoise']],
  [GECKO, ['tokay', 'tokay gecko']],
  [MUNIA, ['red munia', 'lal munia', 'red avadavat', 'strawberry finch', 'green avadavat', 'scaly breasted munia', 'spotted munia',
    'tricoloured munia', 'tricolored munia', 'black headed munia', 'white rumped munia', 'indian silverbill']],
  [SNAKE, ['indian rock python', 'rock python', 'cobra', 'indian cobra', 'king cobra', 'rat snake', 'indian rat snake', 'russell viper',
    'russells viper', 'krait', 'sand boa', 'red sand boa']],
] as Array<[string, string[]]>).flatMap(([why, names]) => names.map(n => [norm(n), why] as [string, string])));

/**
 * The list in use: the built-in names above with the admin's changes (Admin > Master Data > Protected wildlife,
 * wildlife_other_names, migration 171) - a name the admin added, and a built-in one switched off. Read into memory at
 * server start and again after every admin change (WildlifeAdminService), so a check never waits on the database.
 */
let OTHER_NAMES: Record<string, string> = { ...BUILT_IN_OTHER_NAMES };

/** The list in use now (built-in plus the admin's changes). */
export const currentOtherNames = (): Readonly<Record<string, string>> => OTHER_NAMES;

/** The same spelling rule every check uses (lower case, one space for spaces, - and _). */
export const wildlifeNameKey = (v: unknown) => norm(clean(v));

export async function loadAdminOtherNames(): Promise<void> {
  const r = await database.query(`SELECT name, reason, is_active FROM wildlife_other_names`);
  const map: Record<string, string> = { ...BUILT_IN_OTHER_NAMES };
  for (const row of r?.rows || []) {
    const n = norm(String(row.name || ''));
    if (!n) continue;
    if (row.is_active) map[n] = String(row.reason || map[n] || 'protected under the Wild Life (Protection) Act 1972');
    else delete map[n];
  }
  OTHER_NAMES = map;
}

export const GENERIC_BREEDS = new Set(['mixed', 'other', 'unknown', 'cross', 'crossbred', 'crossbreed', 'cross breed', 'local', 'desi', 'nondescript', 'non descript', 'not known']);

/** The legal reason when the typed species or breed is another name for a held animal. */
export function otherNameHold(...texts: unknown[]): string | null {
  for (const t of texts) {
    const n = norm(clean(t));
    if (n && OTHER_NAMES[n]) return OTHER_NAMES[n];
  }
  return null;
}

class WildlifeRule {
  /** The legal reason a species (by code or label) or one of its breeds is held, or null when it may be kept. */
  async holdOf(species: unknown, breed?: unknown): Promise<string | null> {
    const sp = clean(species);
    const br = clean(breed);
    // "Other", "Bird" or any species with a typed breed that is another name for a held animal (A2).
    const named = otherNameHold(sp, br);
    if (named) return named;
    if (!sp) return null;
    const r = await database.query(
      `SELECT COALESCE(s.legal_hold, b.legal_hold) AS hold
         FROM master_species s
         LEFT JOIN master_breeds b ON b.species_id = s.id AND $2::text <> '' AND LOWER(b.name) = LOWER($2::text) AND b.legal_hold IS NOT NULL
        WHERE (LOWER(s.code) = LOWER($1::text) OR LOWER(s.label) = LOWER($1::text))
          AND (s.legal_hold IS NOT NULL OR b.legal_hold IS NOT NULL)
        LIMIT 1`,
      [sp, br]
    );
    if (r.rows[0]?.hold) return r.rows[0].hold;
    // A held breed typed under another species ("Tokay" under Other).
    if (!br) return null;
    // Never the shared words ("Mixed", "Other") that every species has: only a held breed's own name.
    if (GENERIC_BREEDS.has(norm(br))) return null;
    const b = await database.query(`SELECT legal_hold FROM master_breeds WHERE LOWER(name) = LOWER($1::text) AND legal_hold IS NOT NULL LIMIT 1`, [br]);
    return b.rows[0]?.legal_hold ?? null;
  }

  /**
   * Every name (lower case, spaces for - and _) that means protected wildlife: held species codes and labels, held breed
   * names (never the shared Mixed / Other) and the other names above. The record screens use it to show the
   * forest-department note on a rescued animal (HP-038); the rule itself stays here.
   */
  async names(): Promise<string[]> {
    const r = await database.query(
      `SELECT LOWER(code) AS n FROM master_species WHERE legal_hold IS NOT NULL
       UNION SELECT LOWER(label) FROM master_species WHERE legal_hold IS NOT NULL
       UNION SELECT LOWER(name) FROM master_breeds WHERE legal_hold IS NOT NULL`);
    const out = new Set<string>(Object.keys(OTHER_NAMES));
    for (const row of r.rows) { const n = norm(String(row.n || '')); if (n && !GENERIC_BREEDS.has(n)) out.add(n); }
    return [...out].sort();
  }

  /** HP-037: the CITES listing when this exotic breed must be registered under the 2024 rules, else null. */
  async registrationOf(species: unknown, breed: unknown): Promise<string | null> {
    const sp = clean(species), br = clean(breed);
    if (!sp || !br) return null;
    const r = await database.query(
      `SELECT b.needs_registration FROM master_breeds b JOIN master_species s ON s.id = b.species_id
        WHERE (LOWER(s.code) = LOWER($1::text) OR LOWER(s.label) = LOWER($1::text)) AND LOWER(b.name) = LOWER($2::text)
          AND b.needs_registration IS NOT NULL LIMIT 1`, [sp, br]);
    return r.rows[0]?.needs_registration ?? null;
  }

  /** A sale listing of such a breed carries its registration number (LASRR Rules 2024: no transfer without it). */
  async assertRegisteredForSale(species: unknown, breed: unknown, registrationNo: unknown): Promise<void> {
    if (clean(registrationNo)) return;
    if (await this.registrationOf(species, breed)) throw new ValidationError(REGISTRATION_MESSAGE, undefined, 'MP_WILDLIFE_REGISTRATION');
  }

  /**
   * HP-038: an owner who already had a protected wild animal recorded is told once, in their language (the notification
   * carries message codes the screen says in the person's language), what the law asks. Run at server start; idempotent.
   */
  async noticeExistingKeepers(): Promise<number> {
    const r = await database.query(
      `INSERT INTO notifications (user_id, type, title, message, metadata)
       SELECT DISTINCT a.owner_id, 'system', 'Protected wildlife in your animals', $1,
              jsonb_build_object('type', 'protected_wildlife_notice',
                'i18n', jsonb_build_object('title', jsonb_build_object('code', $2::text), 'body', jsonb_build_object('code', $3::text)))
         FROM animals a
        WHERE a.owner_id IS NOT NULL AND COALESCE(a.is_active, true)
          AND (LOWER(REGEXP_REPLACE(TRIM(COALESCE(a.species, '')), '[[:space:]_-]+', ' ', 'g')) = ANY($4::text[])
            OR LOWER(REGEXP_REPLACE(TRIM(COALESCE(a.breed, '')), '[[:space:]_-]+', ' ', 'g')) = ANY($4::text[])
            OR EXISTS (
            SELECT 1 FROM master_species s
              LEFT JOIN master_breeds b ON b.species_id = s.id AND b.legal_hold IS NOT NULL AND LOWER(b.name) = LOWER(COALESCE(a.breed, ''))
                                       AND LOWER(b.name) NOT IN ('mixed', 'other')
             WHERE (LOWER(s.code) = LOWER(COALESCE(a.species, '')) OR LOWER(s.label) = LOWER(COALESCE(a.species, '')))
               AND (s.legal_hold IS NOT NULL OR b.id IS NOT NULL)))
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = a.owner_id AND n.metadata->>'type' = 'protected_wildlife_notice')`,
      [KEEPER_NOTICE, 'AN_WILDLIFE_NOTICE_TITLE', 'AN_WILDLIFE_NOTICE_BODY', Object.keys(OTHER_NAMES)]);
    return r.rowCount || 0;
  }

  /**
   * Migration 167 closed open listings of a held master species or breed; a listing typed under another name of one
   * ("Peafowl", "Indian Ringneck") is closed here, once at server start, with the same words to the seller.
   */
  async closeListingsUnderOtherNames(): Promise<number> {
    const r = await database.query(
      `UPDATE marketplace_listings l
          SET status = 'rejected', updated_at = NOW(), rejection_reason = $1
        WHERE l.status NOT IN ('deleted', 'rejected', 'rehomed', 'sold', 'expired')
          AND (LOWER(REGEXP_REPLACE(TRIM(COALESCE(l.species, '')), '[[:space:]_-]+', ' ', 'g')) = ANY($2::text[])
            OR LOWER(REGEXP_REPLACE(TRIM(COALESCE(l.breed, '')), '[[:space:]_-]+', ' ', 'g')) = ANY($2::text[]))`,
      [LISTING_CLOSED_REASON, Object.keys(OTHER_NAMES)]);
    return r.rowCount || 0;
  }

  /** Refuses, in words, keeping or selling a protected wild animal. */
  async assertKeepable(species: unknown, breed?: unknown): Promise<void> {
    if (await this.holdOf(species, breed)) throw new ValidationError(WILDLIFE_MESSAGE, undefined, 'AN_PROTECTED_WILDLIFE');
  }
}

/** The same words migration 167 gives the seller of a closed listing. */
export const LISTING_CLOSED_REASON =
  "This animal is protected wildlife under India's Wild Life (Protection) Act, so it cannot be offered for sale. The listing was closed.";

export const KEEPER_NOTICE =
  "An animal you recorded is protected wildlife under India's Wild Life (Protection) Act. It cannot be kept as a pet or farm animal or sold. Please tell your state forest department (range office); a vet can help until they take it into care.";

export const REGISTRATION_MESSAGE =
  "This animal must be registered under India's Living Animal Species (Reporting and Registration) Rules 2024 before it can be sold. Type its registration number from the PARIVESH certificate, then publish the listing. Nothing was saved.";

export const WILDLIFE_YOUNG_MESSAGE =
  "This animal is protected wildlife, so its young cannot be added here as new animals. Record the birth without adding the young, and tell your state forest department (range office).";

export default new WildlifeRule();
