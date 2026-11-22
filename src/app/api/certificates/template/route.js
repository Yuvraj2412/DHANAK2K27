import { NextResponse } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import { TEMPLATE_BUCKET } from '@/lib/certificateStore';

export const dynamic = 'force-dynamic';

/**
 * Same-origin proxy for uploaded certificate templates stored in Supabase Storage's
 * public `certificate-templates` bucket. Serving template images from the app's own
 * origin ensures HTML5 <canvas>.toDataURL() never fails with CORS tainting on any browser.
 */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const path = String(searchParams.get('path') || '').trim();

    // Strict path validation: only "<workshopId>/template-<digits>.<ext>"
    if (!path || path.includes('..') || !/^[a-z0-9_-]+\/template-\d+\.(png|jpg|jpeg|webp)$/i.test(path)) {
      return NextResponse.json({ error: 'Invalid template path.' }, { status: 400 });
    }

    const supabase = createServerSupabase();
    const { data, error } = await supabase.storage.from(TEMPLATE_BUCKET).download(path);
    if (error || !data) {
      return NextResponse.json({ error: 'Template image not found.' }, { status: 404 });
    }

    const ext = path.split('.').pop().toLowerCase();
    const contentType =
      ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    const bytes = await data.arrayBuffer();

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch (err) {
    console.error('[api/certificates/template GET]', err);
    return NextResponse.json({ error: 'Failed to fetch template image.' }, { status: 500 });
  }
}
