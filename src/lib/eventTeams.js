// Shared by /api/team (user-facing), /api/admin/team (admin edits),
// /api/save-registration, and /api/tiqr/webhook.
import { resolveEventGroupSize } from '@/lib/groupSize';

/** Merges eventId into a teammate's own registrations row, same union
 * semantics as /api/save-registration, without touching payment fields
 * they don't otherwise have. */
export async function addEventToUserRegistration(supabase, userId, eventId) {
  const { data: authUser, error: authError } = await supabase.auth.admin.getUserById(userId);
  if (authError || !authUser?.user?.email) return;
  const email = authUser.user.email.toLowerCase();

  // Match on user_id first: an account's registration row can carry a
  // different email than its login email (e.g. imported bookings), and
  // keying on the login email alone would create a second row for the same
  // user, which breaks the single-row profile lookup.
  let { data: existing } = await supabase
    .from('registrations')
    .select('*')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();
  if (!existing) {
    ({ data: existing } = await supabase.from('registrations').select('*').eq('email', email).maybeSingle());
  }

  const existingIds = Array.isArray(existing?.workshop_ids) ? existing.workshop_ids : [];
  if (existingIds.includes(eventId)) return;

  await supabase.from('registrations').upsert(
    [
      {
        email: existing?.email || email,
        user_id: userId,
        workshop_ids: [...new Set([...existingIds, eventId])],
        details: existing?.details || {},
        payment_id: existing?.payment_id || null,
        order_id: existing?.order_id || null,
        amount: existing?.amount || 0,
        status: existing?.status || 'confirmed',
        payment_status: existing?.payment_status || 'team',
        updated_at: new Date().toISOString(),
      },
    ],
    { onConflict: 'email' }
  );
}

/** Removes eventId from a teammate's own registrations row — used when an
 * admin drops someone from a team roster. Leaves the row itself in place
 * (they may have other registrations), just drops this one id. */
export async function removeEventFromUserRegistration(supabase, userId, eventId) {
  const { data: authUser, error: authError } = await supabase.auth.admin.getUserById(userId);
  if (authError || !authUser?.user?.email) return;
  const email = authUser.user.email.toLowerCase();

  const { data: existing } = await supabase
    .from('registrations')
    .select('email, workshop_ids')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();
  const rowEmail = existing?.email || email;

  const existingIds = Array.isArray(existing?.workshop_ids) ? existing.workshop_ids : [];
  if (!existingIds.includes(eventId)) return;

  await supabase
    .from('registrations')
    .update({ workshop_ids: existingIds.filter((id) => id !== eventId), updated_at: new Date().toISOString() })
    .eq('email', rowEmail);
}

/** Looks up a batch of CNS-ids and resolves them to { user_id, unique_code,
 * name } rows, for validating a team roster before writing it (and for
 * displaying teammate names alongside their codes in the admin UI). */
export async function resolveMemberProfiles(supabase, codes) {
  if (codes.length === 0) return { profiles: [], missing: [] };
  const { data } = await supabase.from('profiles').select('user_id, unique_code, name').in('unique_code', codes);
  const found = new Set((data || []).map((p) => p.unique_code));
  return { profiles: data || [], missing: codes.filter((c) => !found.has(c)) };
}

/**
 * Persists pre-payment team rosters into `event_teams` and mirrors each group
 * event into every confirmed teammate's `registrations` row.
 * Used by both /api/save-registration (redirect flow) and /api/tiqr/webhook.
 */
export async function persistCheckoutTeams(
  supabase,
  { teams, leaderUserId, fallbackLeaderCode = '' }
) {
  if (!teams || typeof teams !== 'object') return;

  const teamEntries = Array.isArray(teams)
    ? teams
    : Object.entries(teams).map(([eventId, val]) => ({ eventId, ...(val || {}) }));

  for (const t of teamEntries) {
    const eventId = String(t.eventId || '').trim();
    if (!eventId) continue;

    let leaderCode = String(t.leaderCode || '').trim().toUpperCase();
    if (!leaderCode || leaderCode === 'YOU' || leaderCode === 'DHN-LEADER') {
      const { data: prof } = leaderUserId
        ? await supabase
            .from('profiles')
            .select('unique_code')
            .eq('user_id', leaderUserId)
            .maybeSingle()
        : { data: null };
      leaderCode = String(prof?.unique_code || fallbackLeaderCode || '')
        .trim()
        .toUpperCase();
    }

    if (!leaderUserId || !leaderCode) {
      console.warn(
        '[eventTeams] Skipping event_teams upsert (missing leader user_id or unique_code):',
        { eventId, hasUserId: Boolean(leaderUserId), leaderCode }
      );
      continue;
    }

    const rawCodes = Array.isArray(t.memberCodes)
      ? t.memberCodes
      : Array.isArray(t.members)
        ? t.members.map((m) => (typeof m === 'string' ? m : m?.code))
        : [];

    const allMemberCodes = [
      ...new Set([
        leaderCode,
        ...rawCodes.map((c) => String(c || '').trim().toUpperCase()),
      ]),
    ].filter(Boolean);

    const { groupSize: requiredGroupSize } = await resolveEventGroupSize(
      supabase,
      eventId
    );
    const isTeamFull =
      allMemberCodes.length >= (Number(t.groupSize) || requiredGroupSize);

    const { error: teamUpsertError } = await supabase.from('event_teams').upsert(
      {
        event_id: eventId,
        leader_user_id: leaderUserId,
        leader_unique_code: leaderCode,
        member_codes: allMemberCodes,
        confirmed: isTeamFull,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'event_id,leader_user_id' }
    );

    if (teamUpsertError) {
      console.warn('[eventTeams] event_teams upsert warning:', teamUpsertError.message);
    }

    const nonLeaderCodes = allMemberCodes.filter((c) => c !== leaderCode);
    if (nonLeaderCodes.length > 0) {
      const { profiles: teammateProfiles } = await resolveMemberProfiles(
        supabase,
        nonLeaderCodes
      );
      for (const tp of teammateProfiles) {
        if (tp.user_id) {
          await addEventToUserRegistration(supabase, tp.user_id, eventId);
        }
      }
    }
  }
}
