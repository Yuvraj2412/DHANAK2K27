import { NextResponse, after } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import { requireAdmin } from '@/lib/adminAuth';
import {
  formatScanResult,
  getCachedScanCatalogMeta,
  hydrateAttendeeTeams,
} from '@/lib/scanLookup';

/**
 * Admin Check In tab: scans a QR (DHN-id), stamps profiles.checked_in_at the
 * first time only, and returns the full attendee record + team roster for the popup.
 * Re-scanning an already-checked-in attendee never overwrites the timestamp.
 */
export async function POST(req) {
  try {
    const supabase = createServerSupabase();
    const body = await req.json().catch(() => ({}));
    const code = String(body?.code || '').trim().toUpperCase();
    if (!code) {
      return NextResponse.json({ success: false, message: 'code is required.' }, { status: 400 });
    }

    // Round-trip 1: verify admin & load full profile simultaneously
    const [admin, profileRes] = await Promise.all([
      requireAdmin(req, supabase),
      supabase.from('profiles').select('*').eq('unique_code', code).maybeSingle(),
    ]);

    if (!admin) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile, error: profileError } = profileRes;
    if (profileError) {
      console.error('[admin/checkin POST] profile lookup', profileError);
      return NextResponse.json({ success: false, message: profileError.message }, { status: 500 });
    }

    if (!profile) {
      return NextResponse.json({ success: false, message: 'No attendee found for that code.' }, { status: 404 });
    }

    const alreadyCheckedIn = Boolean(profile.checked_in_at);
    const stampedAt = alreadyCheckedIn ? profile.checked_in_at : new Date().toISOString();

    // Round-trip 2: stamp check-in (if first time), load registration, teams, and cached catalog meta in parallel
    const [updateRes, regRes, teamsRes, catalogMeta] = await Promise.all([
      alreadyCheckedIn
        ? Promise.resolve({ error: null })
        : supabase
            .from('profiles')
            .update({ checked_in_at: stampedAt })
            .eq('user_id', profile.user_id),
      supabase
        .from('registrations')
        .select('email, workshop_ids, details, payment_status, amount')
        .eq('user_id', profile.user_id)
        .maybeSingle(),
      supabase
        .from('event_teams')
        .select('id, event_id, leader_user_id, leader_unique_code, member_codes, confirmed')
        .or(`leader_user_id.eq.${profile.user_id},member_codes.cs.{${code}}`),
      getCachedScanCatalogMeta(supabase),
    ]);

    if (updateRes?.error) {
      return NextResponse.json({ success: false, message: updateRes.error.message }, { status: 500 });
    }
    if (regRes?.error) {
      return NextResponse.json({ success: false, message: regRes.error.message }, { status: 500 });
    }

    const registration = regRes.data || null;
    const updatedProfile = alreadyCheckedIn
      ? profile
      : { ...profile, checked_in_at: stampedAt };

    const rawTeams = teamsRes?.data || [];
    const teams =
      rawTeams.length > 0
        ? await hydrateAttendeeTeams(supabase, rawTeams, code, catalogMeta)
        : [];

    // Ensure the attendee's own fresh checked_in_at is reflected immediately inside team members
    for (const t of teams) {
      for (const m of t.members) {
        if (m.unique_code === code && !m.checked_in_at) {
          m.checked_in_at = stampedAt;
        }
      }
    }

    const data = formatScanResult(updatedProfile, registration, catalogMeta, teams);

    // Log audit entry in the background so gate check-in returns immediately
    if (!alreadyCheckedIn) {
      after(async () => {
        try {
          await supabase.from('admin_logs').insert({
            admin_callsign: admin.callsign,
            admin_name: admin?.name || null,
            action: 'check_in',
            target_user_id: profile.user_id,
            target_email: registration?.email || profile.email || null,
            changes: { after: { checked_in_at: stampedAt } },
          });
        } catch (logErr) {
          console.error('[admin/checkin POST] audit log insert failed', logErr);
        }
      });
    }

    return NextResponse.json({
      success: true,
      already_checked_in: alreadyCheckedIn,
      data,
    });
  } catch (err) {
    console.error('[admin/checkin POST]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
