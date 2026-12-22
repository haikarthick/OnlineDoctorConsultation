/** An appointment in one of these states no longer connects the vet to anyone: it never happened or it moved to another one. */
export const DEAD_BOOKING_STATUSES = ['cancelled', 'missed', 'rescheduled', 'payment_expired', 'referred'];
const DEAD_LIST = DEAD_BOOKING_STATUSES.map((s) => `'${s}'`).join(', ');
/**
 * NOTHING A VET CREATES ALONE GIVES THAT VET ACCESS. An appointment counts only when someone else asked for it
 * (a vet who is on a farm team could otherwise book themselves and keep the access after being removed).
 */
export const askedBookingSql = (b: string): string => `${b}.pet_owner_id <> ${b}.veterinarian_id`;
/** How long a vet keeps access after a completed appointment. ONE number for every vet-access rule (FarmAccessService re-exports it). */
export const VET_ACCESS_DAYS = 30;
/**
 * An appointment connects the vet to the animal and its owner only once it is CONFIRMED (and for VET_ACCESS_DAYS after it was completed).
 * A pending request, a missed or cancelled one gives nothing: the owner has not been accepted yet, and nothing the vet does alone counts.
 * This is the same window as FarmAccessService.consultingVetMayRead - keep the two in step.
 */
export const liveBookingSql = (b: string): string =>
  `((${b}.status = 'confirmed' OR (${b}.status = 'completed' AND ${b}.updated_at >= NOW() - INTERVAL '${VET_ACCESS_DAYS} days')) AND ${askedBookingSql(b)})`;
/**
 * VPR-242: an appointment or consultation from BEFORE the animal changed owner gives nothing - the previous family's vet loses
 * the animal at the handover. `row` is the booking / consultation alias, `animal` the animal id expression. Use it beside
 * liveBookingSql / grantingConsultationSql wherever an animal-scoped window decides access (AnimalAccessService and
 * FarmAccessService.consultingVetMayRead carry the same cut inline).
 */
export const ownerSinceSql = (row: string, animal: string): string =>
  `NOT EXISTS (SELECT 1 FROM animals oc WHERE oc.id = ${animal} AND oc.owner_since IS NOT NULL AND oc.owner_since > ${row}.created_at)`;
/** A consultation counts unless it was cancelled or the appointment it was opened from is dead. */
export const liveConsultationSql = (c: string): string =>
  `(${c}.status <> 'cancelled' AND NOT EXISTS (SELECT 1 FROM bookings dead WHERE dead.id = ${c}.booking_id AND dead.status IN (${DEAD_LIST})))`;

/**
 * May this consultation be the REASON a vet reaches someone's data? It must be live, and either someone other than the vet
 * opened it, or it came from an appointment someone else made about the same animal / group. A vet's own consultation is
 * a record of care given under access they already had - it never extends that access. (Rows from before created_by was
 * recorded have no creator and keep counting.) Use liveConsultationSql only to check that a LINK to a consultation is valid.
 */
export const grantingConsultationSql = (c: string): string =>
  `(${liveConsultationSql(c)} AND (${c}.created_by IS DISTINCT FROM ${c}.veterinarian_id OR EXISTS (SELECT 1 FROM bookings src
      WHERE src.id = ${c}.booking_id AND ${liveBookingSql('src')}
        AND (${c}.animal_id IS NULL OR src.animal_id = ${c}.animal_id) AND (${c}.group_id IS NULL OR src.group_id = ${c}.group_id))))`;

/**
 * When is a person a vet's client? They have a live booking with the vet or have had a consultation with them.
 * ONE rule for: the patient picker on the prescription screen, opening a client's animals, and prescribing for them.
 * `vet` and `client` are SQL expressions (a parameter such as $1, or a column such as users.id) - never user input.
 */
export const vetClientSql = (vet: string, client: string): string =>
  `(EXISTS (SELECT 1 FROM bookings vb WHERE vb.veterinarian_id = ${vet} AND vb.pet_owner_id = ${client} AND ${liveBookingSql('vb')})
    OR EXISTS (SELECT 1 FROM consultations vc WHERE vc.veterinarian_id = ${vet} AND vc.user_id = ${client} AND ${grantingConsultationSql('vc')}))`;
