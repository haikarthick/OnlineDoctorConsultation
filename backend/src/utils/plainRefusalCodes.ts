/**
 * Codes for refusals that handlers answer with a plain sentence (no AppError), so the app can say them in the person's
 * language. ONE table, applied by middleware/safeErrorResponse. A refusal that has its own code keeps it.
 */
const EXACT: Record<string, string> = {
  'Please sign in again.': 'GEN_SIGN_IN',
  'Authentication required': 'GEN_SIGN_IN',
  'Unauthorized': 'GEN_SIGN_IN',
  'Invalid token': 'GEN_SIGN_IN',
  'User no longer exists. Please register again.': 'GEN_SIGN_IN',
  'You were signed out on all your devices. Please sign in again.': 'GEN_SIGN_IN',
  'Invalid or expired password reset link.': 'AU_RESET_LINK',
  'This password reset link has already been used. Please request a new one.': 'AU_RESET_LINK',
  'This password reset link has expired. Please request a new one.': 'AU_RESET_LINK',
  'Payment for this booking has not been completed. Please complete payment before starting the consultation.': 'PY_NOT_COMPLETED',
  'Payment for this booking has failed. Please complete payment before starting the consultation.': 'PY_NOT_COMPLETED',
  'Payment for this booking has not been completed. The video session cannot start until payment is done.': 'PY_NOT_COMPLETED',
  'Only confirmed or pending bookings can be marked as no-show': 'BK_NOSHOW_STATUS',
  'Requested role is the same as your current role': 'AU_SAME_ROLE',
  'You already have a pending role change request': 'AU_ROLE_PENDING',
  'Request is no longer pending': 'ADM_STEP_NOT_ALLOWED',
  'Request not found or already processed': 'ADM_STEP_NOT_ALLOWED',
  'This invite has expired. Ask your administrator to resend.': 'HSP_INVITE_EXPIRED',
  'Invalid, expired, or already used invite': 'HSP_INVITE_INVALID',
  'Invite not found': 'HSP_INVITE_INVALID',
  'An account with this email already exists. Please log in.': 'AU_EMAIL_TAKEN',
  'This user is already a member of this network': 'HSP_ALREADY_MEMBER',
  'A pending invite already exists for this email address': 'INV_WAITING',
  'New password must be at least 8 characters': 'HSP_PASSWORD_SHORT',
  'Maximum 500 animals per import': 'HSP_IMPORT_LIMIT',
  'No valid fields to update': 'HSP_NOTHING_CHANGED',
  'No fields to update': 'HSP_NOTHING_CHANGED',
  'Duplicate detected': 'HSP_DUPLICATE_ANIMAL',
  'Possible duplicate detected': 'HSP_DUPLICATE_ANIMAL',
  'No file provided. Use field name "file".': 'GEN_NO_FILE',
  'No image file uploaded. Please attach a scan/X-ray/MRI image.': 'GEN_NO_FILE',
  'Animal not found': 'AN_NOT_FOUND',
  'Booking not found': 'BK_NOT_FOUND',
  'Network not found': 'HSP_NETWORK_NOT_FOUND',
  'Hospital not found': 'HSP_NOT_FOUND',
  'Animal group not found': 'FMG_GROUP_NOT_FOUND',
  'That group was not found. It may have been removed.': 'FMG_GROUP_NOT_FOUND',
  'Cycle not found': 'FMG_CYCLE_NOT_FOUND',
  'Prescription not found': 'MD_RX_NOT_FOUND',
  'User not found': 'ADM_USER_NOT_FOUND',
  'Not found': 'ADM_ITEM_NOT_FOUND',
  'Secondary role not found for this user': 'ADM_ITEM_NOT_FOUND',
  'Cannot remove the primary role': 'ADM_PRIMARY_ROLE',
  'Invalid folder name': 'FORM_INVALID',
  'Invalid signature': 'FORM_INVALID',
  'Invalid review_status': 'FORM_INVALID',
  "environment must be 'test' or 'live'": 'FORM_INVALID',
  'from/to must be YYYY-MM-DD': 'VAL_DATE',
  'ratePercent must be between 0 and 100': 'ADM_PERCENT',
  'commissionPercentOverride must be between 0 and 100': 'ADM_PERCENT',
  'commissionFlatOverride must be a non-negative amount': 'ADM_AMOUNT',
  'Enter a valid mobile number, for example 98765 43210.': 'VAL_PHONE',
  "Enter the patient's name and email so the invitation can reach them.": 'HSP_WALKIN_DETAILS',
  'Network hospitals register walk-ins through their own hospital-network workflow.': 'HSP_WALKIN_NETWORK',
};

export function codeForPlainRefusal(status: number, message: unknown): string | undefined {
  if (status < 400 || status >= 500 || status === 403 || typeof message !== 'string') return undefined;
  if (EXACT[message]) return EXACT[message];
  // A choice outside the allowed list: the screen offers only allowed ones, so the general form sentence is enough.
  if (/ must be one of: |^Invalid network role\. Allowed: /.test(message)) return 'FORM_INVALID';
  if (/^Invite has been \w+$/.test(message)) return 'HSP_INVITE_INVALID';
  if (/^[\w ,'()\/.-]{0,80}\b(is|are) required\.?$|^[\w ]{1,30} required$/.test(message)) return 'GEN_MISSING';
  if (/^([A-Z][\w-]*)( [\w-]+){0,3} not found$/.test(message)) return 'ADM_ITEM_NOT_FOUND';
  return undefined;
}
