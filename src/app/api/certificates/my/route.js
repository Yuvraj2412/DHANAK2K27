import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createServerSupabase } from '../../_supabase-server';
import {
  normalizeDhnId,
  readCertificateIndex,
  readWorkshopCertificateData,
} from '@/lib/certificateStore';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function createAnonAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Returns ONLY the signed-in user's own released workshop certificates,
 * matched strictly by their profile's `unique_code` (DHN-ID).
 */
export async function GET(req) {
  try {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const authClient = createAnonAuthClient();
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData?.user?.id) {
      return NextResponse.json({ success: false, message: 'Invalid session' }, { status: 401 });
    }

    const supabase = createServerSupabase();
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('unique_code, name, college')
      .eq('user_id', authData.user.id)
      .maybeSingle();

    if (profileErr) {
      return NextResponse.json({ success: false, message: profileErr.message }, { status: 500 });
    }

    const userDhnId = normalizeDhnId(profile?.unique_code);
    if (!userDhnId) {
      return NextResponse.json(
        { success: true, dhnId: null, certificates: [] },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const index = await readCertificateIndex(supabase);
    const releasedSummaries = Object.values(index.workshops || {}).filter(
      (w) => w.isReleased && w.templateUrl && (w.participantCount || 0) > 0
    );

    if (releasedSummaries.length === 0) {
      return NextResponse.json(
        { success: true, dhnId: userDhnId, certificates: [] },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const workshopRecords = await Promise.all(
      releasedSummaries.map((w) => readWorkshopCertificateData(supabase, w.workshopId))
    );

    const certificates = [];
    const seenKeys = new Set();
    for (const ws of workshopRecords) {
      if (!ws || !ws.isReleased || !ws.templateUrl) continue;
      const match = (ws.participants || []).find(
        (p) => normalizeDhnId(p.dhnId) === userDhnId
      );
      if (!match) continue;

      const dedupKey = `${ws.workshopId}::${match.certificateId || userDhnId}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      certificates.push({
        workshopId: ws.workshopId,
        workshopTitle: ws.workshopTitle,
        workshopDate: ws.workshopDate,
        templateUrl: ws.templateUrl,
        templatePath: ws.templatePath || '',
        layout: ws.layout,
        participantName: match.name || profile?.name || 'Participant',
        college: match.college || profile?.college || '',
        dhnId: userDhnId,
        certificateId: match.certificateId,
        releasedAt: ws.releasedAt || ws.updatedAt,
      });
    }

    certificates.sort((a, b) => String(b.releasedAt || '').localeCompare(String(a.releasedAt || '')));

    return NextResponse.json(
      { success: true, dhnId: userDhnId, certificates },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (err) {
    console.error('[api/certificates/my GET]', err);
    return NextResponse.json(
      { success: false, message: err?.message || 'Failed to load certificates.' },
      { status: 500 }
    );
  }
}
