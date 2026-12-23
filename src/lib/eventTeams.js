// Shared by /api/team (user-facing), /api/admin/team (admin edits),
// /api/save-registration, and /api/tiqr/webhook.
import { resolveEventGroupSize } from '@/lib/groupSize';
import { DHANAK_EVENTS } from '@/lib/dhanakEvents';
import { DHANAK_WORKSHOPS } from '@/lib/dhanakWorkshops';
import {
  isMailerConfigured,
  sendDhanakTeamAddedEmail,
} from '@/lib/dhanakMailer';
import { resolvePublicSiteUrl } from '@/lib/orderConfirmationEmail';

const STATIC_EVENT_MAP = Object.fromEntries(
  [...DHANAK_EVENTS, ...DHANAK_WORKSHOPS].map((item) => [item.id, item])
);

async function resolveEventEmailMeta(supabase, eventId) {
  const staticItem = STATIC_EVENT_MAP[eventId];
  if (staticItem) {
    return {
      title: staticItem.title || eventId,
      date: staticItem.eventDate || staticItem.timing || '',
      venue: staticItem.venue || '',
      image: staticItem.image || '',
    };
  }
  try {
    const { data: row } = await supabase
      .from('catalog_items')
      .select('title, event_date, timing, venue, image')
      .eq('id', eventId)
      .maybeSingle();
    if (row) {
      return {
        title: row.title || eventId,
        date: row.event_date || row.timing || '',
        venue: row.venue || '',
        image: row.image || '',
      };
    }
  } catch {
    // Non-fatal fallback
  }
  return { title: eventId, date: '', venue: '', image: '' };
}

/**
 * Sends a custom DHANAK 2027 email to each newly added non-leader teammate.
 * Non-fatal: SMTP issues never roll back team creation or checkout.
 */
export async function notifyAddedTeamMembers(
  supabase,
  { req = null, eventId, leaderCode = '', addedCodes = [], fullRosterCodes = [] }
) {
  if (!isMailerConfigured() || !eventId) return { sent: 0 };
  const normLeader = String(leaderCode || '').trim().toUpperCase();
  const targetCodes = [
    ...new Set(
      (Array.isArray(addedCodes) ? addedCodes : [])
        .map((c) => String(c || '').trim().toUpperCase())
        .filter((c) => c && c !== normLeader)
    ),
  ];
  if (targetCodes.length === 0) return { sent: 0 };

  try {
    const rosterCodes = [
      ...new Set(
        [normLeader, ...(Array.isArray(fullRosterCodes) ? fullRosterCodes : []), ...targetCodes]
          .map((c) => String(c || '').trim().toUpperCase())
          .filter(Boolean)
      ),
    ];

    const [{ data: profiles }, eventMeta] = await Promise.all([
      supabase
        .from('profiles')
        .select('user_id, unique_code, name, email')
        .in('unique_code', rosterCodes),
      resolveEventEmailMeta(supabase, eventId),
    ]);

    const profileByCode = new Map(
      (profiles || []).map((p) => [String(p.unique_code || '').trim().toUpperCase(), p])
    );

    const leaderProfile = profileByCode.get(normLeader) || null;
    const leaderName = leaderProfile?.name || normLeader || 'Your Team Leader';
    const siteUrl = resolvePublicSiteUrl(req);

    const teamMembers = rosterCodes.map((code) => {
      const p = profileByCode.get(code);
      return {
        code,
        name: p?.name || '',
        isLeader: code === normLeader,
      };
    });

    const results = await Promise.allSettled(
      targetCodes.map(async (code) => {
        const prof = profileByCode.get(code);
        if (!prof) return false;

        let memberEmail = String(prof.email || '').trim().toLowerCase();
        if (!memberEmail && prof.user_id) {
          const { data: authUser } = await supabase.auth.admin.getUserById(prof.user_id);
          memberEmail = String(authUser?.user?.email || '').trim().toLowerCase();
        }
        if (!memberEmail) return false;

        await sendDhanakTeamAddedEmail({
          to: memberEmail,
          memberName: prof.name || 'Participant',
          memberPassCode: code,
          leaderName,
          leaderPassCode: normLeader,
          eventTitle: eventMeta.title,
          eventDate: eventMeta.date,
          eventVenue: eventMeta.venue,
          eventImage: eventMeta.image,
          teamMembers,
          siteUrl,
        });
        return true;
      })
    );

    const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
    return { sent };
  } catch (err) {
    console.warn('[eventTeams] notifyAddedTeamMembers non-fatal error:', err?.message || err);
    return { sent: 0 };
  }
}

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
  { teams, leaderUserId, fallbackLeaderCode = '', req = null }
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

    // Check existing team roster before upsert so we only email newly added teammates
    const { data: prevTeam } = await supabase
      .from('event_teams')
      .select('member_codes')
      .eq('event_id', eventId)
      .eq('leader_user_id', leaderUserId)
      .maybeSingle();

    const prevCodeSet = new Set(
      (Array.isArray(prevTeam?.member_codes) ? prevTeam.member_codes : []).map((c) =>
        String(c || '').trim().toUpperCase()
      )
    );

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

      const newlyAddedCodes = nonLeaderCodes.filter((c) => !prevCodeSet.has(c));
      if (newlyAddedCodes.length > 0) {
        await notifyAddedTeamMembers(supabase, {
          req,
          eventId,
          leaderCode,
          addedCodes: newlyAddedCodes,
          fullRosterCodes: allMemberCodes,
        });
      }
    }
  }
}
