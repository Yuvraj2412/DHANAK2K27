import { NextResponse } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import { ADMIN_SESSION_COOKIE, requireAdmin } from '@/lib/adminAuth';

/**
 * Admin logout: appends a 'logout' row to admin_logs (if currently signed in)
 * and clears the standalone HttpOnly admin session cookie.
 */
export async function POST(req) {
  try {
    const supabase = createServerSupabase();
    const admin = await requireAdmin(req, supabase);

    if (admin) {
      await supabase.from('admin_logs').insert({
        admin_callsign: admin.callsign,
        admin_name: admin.name || null,
        action: 'logout',
        target_user_id: null,
        target_email: null,
        changes: null,
      });
    }

    const response = NextResponse.json({ success: true });
    response.cookies.set(ADMIN_SESSION_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0,
    });
    return response;
  } catch (err) {
    console.error('[admin/logout]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
