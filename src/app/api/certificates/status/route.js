import { NextResponse } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import { readCertificateIndex } from '@/lib/certificateStore';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Public read-only list of workshops whose certificates have been released by admin.
 * Exposes ONLY non-personal workshop metadata (no participant names or DHN-IDs).
 */
export async function GET() {
  try {
    const supabase = createServerSupabase();
    const index = await readCertificateIndex(supabase);

    const releasedWorkshops = Object.values(index.workshops || {})
      .filter((w) => w.isReleased && w.templateUrl && (w.participantCount || 0) > 0)
      .map((w) => ({
        workshopId: w.workshopId,
        workshopTitle: w.workshopTitle || w.workshopId,
        workshopDate: w.workshopDate || '',
        releasedAt: w.releasedAt || w.updatedAt || null,
      }))
      .sort((a, b) => String(b.releasedAt || '').localeCompare(String(a.releasedAt || '')));

    return NextResponse.json(
      { success: true, releasedWorkshops },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (err) {
    console.error('[api/certificates/status GET]', err);
    return NextResponse.json(
      { success: true, releasedWorkshops: [] },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
