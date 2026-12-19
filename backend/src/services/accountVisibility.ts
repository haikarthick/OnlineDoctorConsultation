/**
 * ONE rule for "may another person see this person (or what they own)" (EN-16, VPR-220).
 *
 * A person is visible to others only while their account is active. A frozen, suspended or archived account is hidden, and every
 * reader that shows a person, or something that person owns (a listing, a team seat, a review, an animal found at a desk), uses
 * this fragment instead of its own `is_active = true`. Their records are never deleted or flagged: restoring the account brings
 * everything back as it was. The guard test `backend/tests/unit/accountVisibility.guard.test.ts` lists the readers that must use it.
 *
 * Pass the alias the query gives the users table, e.g. visibleUserSql('u') -> "(u.is_active = true AND COALESCE(u.account_status, 'active') = 'active')".
 * The alias is a code constant, never user input.
 */
export function visibleUserSql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('visibleUserSql: alias must be a plain identifier');
  return `(${alias}.is_active = true AND COALESCE(${alias}.account_status, 'active') = 'active')`;
}

/** The same rule for a user row already read into memory. */
export function isVisibleUser(row: { is_active?: boolean | null; account_status?: string | null } | null | undefined): boolean {
  if (!row) return false;
  return row.is_active !== false && (row.account_status ?? 'active') === 'active';
}
