import { NextResponse } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import { requireAdmin } from '@/lib/adminAuth';
import {
  TEMPLATE_BUCKET,
  DEFAULT_CERT_LAYOUT,
  ensureCertificateBuckets,
  normalizeDhnId,
  sanitizeWorkshopId,
  buildCertificateId,
  sanitizeLayout,
  readCertificateIndex,
  readWorkshopCertificateData,
  saveWorkshopCertificateData,
} from '@/lib/certificateStore';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const ALLOWED_IMAGE_TYPES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/webp', 'webp'],
]);

const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;

function emptyWorkshopRecord(workshopId, workshopTitle = '', workshopDate = '') {
  const safeId = sanitizeWorkshopId(workshopId);
  return {
    workshopId: safeId,
    workshopTitle: workshopTitle || safeId,
    workshopDate: workshopDate || '',
    templateUrl: '',
    templatePath: '',
    layout: { ...DEFAULT_CERT_LAYOUT },
    isReleased: false,
    releasedAt: null,
    updatedAt: null,
    updatedBy: null,
    participants: [],
  };
}

/**
 * GET /api/admin/certificates
 *  - Without ?workshopId=... : returns index summary of all workshops.
 *  - With ?workshopId=...    : returns full config, template, layout, release state, and participants roster.
 */
export async function GET(req) {
  try {
    const supabase = createServerSupabase();
    const admin = await requireAdmin(req, supabase);
    if (!admin) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const workshopId = searchParams.get('workshopId');

    if (workshopId) {
      const safeId = sanitizeWorkshopId(workshopId);
      if (!safeId) {
        return NextResponse.json({ success: false, message: 'Invalid workshopId.' }, { status: 400 });
      }
      const existing = await readWorkshopCertificateData(supabase, safeId);
      return NextResponse.json(
        { success: true, data: existing || emptyWorkshopRecord(safeId) },
        { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
      );
    }

    const index = await readCertificateIndex(supabase);
    return NextResponse.json(
      { success: true, data: index.workshops || {} },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (err) {
    console.error('[api/admin/certificates GET]', err);
    return NextResponse.json(
      { success: false, message: err?.message || 'Failed to load certificate settings.' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/admin/certificates
 *  - multipart/form-data: uploads a custom PNG/JPG/WebP template image for a workshop.
 *  - application/json:
 *      action = 'save_layout'       -> save name/college/ID positioning & styling
 *      action = 'upload_roster'     -> save spreadsheet rows matched by DHN-ID
 *      action = 'add_participant'   -> add/update a single DHN-ID row
 *      action = 'remove_participant'-> remove a DHN-ID row
 *      action = 'clear_roster'      -> clear all rows (auto-unreleases)
 *      action = 'set_release'       -> release or hold certificates for users
 */
export async function POST(req) {
  try {
    const supabase = createServerSupabase();
    const admin = await requireAdmin(req, supabase);
    if (!admin) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    await ensureCertificateBuckets(supabase);
    const contentType = req.headers.get('content-type') || '';

    // ── 1. Multipart upload: custom certificate template PNG/JPG ──
    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      const workshopId = sanitizeWorkshopId(formData.get('workshopId'));
      const workshopTitle = String(formData.get('workshopTitle') || '').trim();
      const workshopDate = String(formData.get('workshopDate') || '').trim();

      if (!workshopId) {
        return NextResponse.json({ success: false, message: 'workshopId is required.' }, { status: 400 });
      }
      if (!file || typeof file.arrayBuffer !== 'function') {
        return NextResponse.json({ success: false, message: 'Template image file is required.' }, { status: 400 });
      }

      const ext = ALLOWED_IMAGE_TYPES.get((file.type || '').toLowerCase());
      if (!ext) {
        return NextResponse.json(
          { success: false, message: 'Only PNG, JPG, or WebP template images are supported.' },
          { status: 400 }
        );
      }

      const arrayBuffer = await file.arrayBuffer();
      if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_TEMPLATE_BYTES) {
        return NextResponse.json(
          { success: false, message: 'Template image must be smaller than 10 MB.' },
          { status: 400 }
        );
      }

      const existing =
        (await readWorkshopCertificateData(supabase, workshopId)) ||
        emptyWorkshopRecord(workshopId, workshopTitle, workshopDate);

      const newPath = `${workshopId}/template-${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from(TEMPLATE_BUCKET)
        .upload(newPath, Buffer.from(arrayBuffer), {
          upsert: true,
          contentType: file.type,
          cacheControl: '31536000',
        });

      if (uploadError) {
        return NextResponse.json(
          { success: false, message: uploadError.message || 'Failed to upload template image.' },
          { status: 500 }
        );
      }

      // Clean up superseded template image in the background
      if (existing.templatePath && existing.templatePath !== newPath) {
        supabase.storage.from(TEMPLATE_BUCKET).remove([existing.templatePath]).catch(() => {});
      }

      const { data: pubData } = supabase.storage.from(TEMPLATE_BUCKET).getPublicUrl(newPath);
      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        workshopTitle: workshopTitle || existing.workshopTitle,
        workshopDate: workshopDate || existing.workshopDate,
        templatePath: newPath,
        templateUrl: pubData?.publicUrl || '',
        updatedBy: admin.callsign,
      });

      await supabase.from('admin_logs').insert({
        admin_callsign: admin.callsign,
        admin_name: admin.name || null,
        action: 'update_certificate_template',
        target_user_id: null,
        target_email: workshopId,
        changes: { templatePath: newPath },
      });

      return NextResponse.json({ success: true, data: saved });
    }

    // ── 2. JSON actions ──
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim();
    const workshopId = sanitizeWorkshopId(body?.workshopId);
    const workshopTitle = String(body?.workshopTitle || '').trim();
    const workshopDate = String(body?.workshopDate || '').trim();

    if (!workshopId) {
      return NextResponse.json({ success: false, message: 'workshopId is required.' }, { status: 400 });
    }

    const existing =
      (await readWorkshopCertificateData(supabase, workshopId)) ||
      emptyWorkshopRecord(workshopId, workshopTitle, workshopDate);

    if (action === 'save_layout') {
      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        workshopTitle: workshopTitle || existing.workshopTitle,
        workshopDate: workshopDate || existing.workshopDate,
        layout: sanitizeLayout(body.layout),
        updatedBy: admin.callsign,
      });
      return NextResponse.json({ success: true, data: saved });
    }

    if (action === 'upload_roster') {
      const incoming = Array.isArray(body.participants) ? body.participants : [];
      const mode = body.mode === 'merge' ? 'merge' : 'replace';

      // Build map of existing participants if merging
      const byDhn = new Map();
      if (mode === 'merge') {
        for (const p of existing.participants || []) {
          const id = normalizeDhnId(p.dhnId);
          if (id) byDhn.set(id, p);
        }
      }

      const rawDhnIds = new Set();
      const cleanedRows = [];
      for (const row of incoming) {
        const dhnId = normalizeDhnId(row?.dhnId);
        if (!dhnId) continue;
        rawDhnIds.add(dhnId);
        cleanedRows.push({
          dhnId,
          name: String(row?.name || '').trim(),
          college: String(row?.college || '').trim(),
        });
      }

      if (cleanedRows.length === 0) {
        return NextResponse.json(
          { success: false, message: 'No valid DHN-ID rows found in the uploaded spreadsheet.' },
          { status: 400 }
        );
      }

      // Cross-reference Supabase `profiles` by unique_code (DHN-ID) so missing names/colleges auto-fill
      const profileByDhn = new Map();
      const dhnList = Array.from(rawDhnIds);
      for (let i = 0; i < dhnList.length; i += 200) {
        const slice = dhnList.slice(i, i + 200);
        const { data: profiles } = await supabase
          .from('profiles')
          .select('unique_code, name, college, email')
          .in('unique_code', slice);
        for (const prof of profiles || []) {
          const code = normalizeDhnId(prof.unique_code);
          if (code) profileByDhn.set(code, prof);
        }
      }

      let matchedProfileCount = 0;
      for (const row of cleanedRows) {
        const prof = profileByDhn.get(row.dhnId);
        if (prof) matchedProfileCount += 1;
        byDhn.set(row.dhnId, {
          dhnId: row.dhnId,
          name: row.name || prof?.name || 'Participant',
          college: row.college || prof?.college || '',
          certificateId: buildCertificateId(workshopId, row.dhnId),
          profileMatched: Boolean(prof),
        });
      }

      const participants = Array.from(byDhn.values()).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      );

      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        workshopTitle: workshopTitle || existing.workshopTitle,
        workshopDate: workshopDate || existing.workshopDate,
        participants,
        updatedBy: admin.callsign,
      });

      await supabase.from('admin_logs').insert({
        admin_callsign: admin.callsign,
        admin_name: admin.name || null,
        action: 'update_certificate_roster',
        target_user_id: null,
        target_email: workshopId,
        changes: { mode, totalParticipants: participants.length, matchedProfiles: matchedProfileCount },
      });

      return NextResponse.json({
        success: true,
        data: saved,
        meta: {
          uploadedRows: cleanedRows.length,
          totalParticipants: participants.length,
          matchedProfiles: matchedProfileCount,
        },
      });
    }

    if (action === 'add_participant') {
      const dhnId = normalizeDhnId(body.dhnId);
      if (!dhnId) {
        return NextResponse.json({ success: false, message: 'Valid DHN-ID is required.' }, { status: 400 });
      }
      const { data: prof } = await supabase
        .from('profiles')
        .select('unique_code, name, college')
        .eq('unique_code', dhnId)
        .maybeSingle();

      const name = String(body.name || '').trim() || prof?.name || 'Participant';
      const college = String(body.college || '').trim() || prof?.college || '';

      const byDhn = new Map((existing.participants || []).map((p) => [normalizeDhnId(p.dhnId), p]));
      byDhn.set(dhnId, {
        dhnId,
        name,
        college,
        certificateId: buildCertificateId(workshopId, dhnId),
        profileMatched: Boolean(prof),
      });

      const participants = Array.from(byDhn.values()).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      );

      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        workshopTitle: workshopTitle || existing.workshopTitle,
        workshopDate: workshopDate || existing.workshopDate,
        participants,
        updatedBy: admin.callsign,
      });

      return NextResponse.json({ success: true, data: saved });
    }

    if (action === 'remove_participant') {
      const dhnId = normalizeDhnId(body.dhnId);
      const participants = (existing.participants || []).filter(
        (p) => normalizeDhnId(p.dhnId) !== dhnId
      );
      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        participants,
        updatedBy: admin.callsign,
      });
      return NextResponse.json({ success: true, data: saved });
    }

    if (action === 'clear_roster') {
      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        participants: [],
        isReleased: false,
        releasedAt: null,
        updatedBy: admin.callsign,
      });
      return NextResponse.json({ success: true, data: saved });
    }

    if (action === 'set_release') {
      const release = Boolean(body.isReleased);
      if (release) {
        if (existing.isReleased) {
          const byText = existing.updatedBy ? ` by ${existing.updatedBy}` : '';
          return NextResponse.json(
            {
              success: false,
              alreadyReleased: true,
              data: existing,
              message: `Certificates for "${existing.workshopTitle || workshopId}" were already released${byText}. Hold / Unrelease first if you intentionally need to re-release.`,
            },
            { status: 409 }
          );
        }
        if (!existing.templateUrl) {
          return NextResponse.json(
            { success: false, message: 'Upload a custom certificate template image before releasing.' },
            { status: 400 }
          );
        }
        if (!existing.participants || existing.participants.length === 0) {
          return NextResponse.json(
            { success: false, message: 'Upload at least one participant (DHN-ID) before releasing.' },
            { status: 400 }
          );
        }
      }

      const saved = await saveWorkshopCertificateData(supabase, {
        ...existing,
        workshopTitle: workshopTitle || existing.workshopTitle,
        workshopDate: workshopDate || existing.workshopDate,
        isReleased: release,
        releasedAt: release ? new Date().toISOString() : null,
        updatedBy: admin.callsign,
      });

      await supabase.from('admin_logs').insert({
        admin_callsign: admin.callsign,
        admin_name: admin.name || null,
        action: release ? 'update_release_certificates' : 'update_unrelease_certificates',
        target_user_id: null,
        target_email: workshopId,
        changes: { isReleased: release, participantCount: saved.participants.length },
      });

      return NextResponse.json({ success: true, data: saved });
    }

    return NextResponse.json({ success: false, message: 'Unknown action.' }, { status: 400 });
  } catch (err) {
    console.error('[api/admin/certificates POST]', err);
    return NextResponse.json(
      { success: false, message: err?.message || 'Certificate operation failed.' },
      { status: 500 }
    );
  }
}
