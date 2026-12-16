// Single-use localStorage keys written during checkout and consumed once by
// /payment-success (or cleared on signOut) so AuthContext does not need to
// pull in the entire TiQR checkout module on every route.
export const CHECKOUT_STORAGE_KEYS = [
  'registration_email',
  'selected_workshops',
  'selected_workshops_meta',
  'registration_details',
  'dhanak_draft_teams',
  'tiqr_booking_uid',
  'tiqr_booking_created_at',
  'tiqr_booking_payment_url',
];
