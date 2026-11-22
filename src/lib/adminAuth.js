import crypto from 'crypto';

// Standalone admin authorization using an HMAC-SHA256 signed session token
// issued exclusively by POST /api/admin/login after verifying callsign + password
// against the `admins` table. Sent via an HttpOnly cookie (`dhanak_admin_session`)
// and/or `Authorization: Bearer <token>`, so /admin never requires signing into
// the main website's email/Google login while remaining protected against
// forged `x-admin-callsign` headers.

export const ADMIN_HEADER = 'x-admin-callsign';
export const ADMIN_SESSION_COOKIE = 'dhanak_admin_session';
const TOKEN_PREFIX = 'dhn_adm_v1.';
const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function getSigningSecret() {
  const base =
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    'dhanak-admin-fallback-secret';
  return crypto.createHash('sha256').update(`dhanak-admin-session:${base}`).digest();
}

export function signAdminSessionToken({ callsign, name, role }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    callsign: String(callsign || '').trim(),
    name: name || null,
    role: role || null,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${TOKEN_PREFIX}${payloadB64}.${sig}`;
}

export function verifyAdminSessionToken(token) {
  if (!token || typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) {
    return null;
  }
  const rest = token.slice(TOKEN_PREFIX.length);
  const parts = rest.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed?.callsign || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Reads the callsign the client sent, from header or query param. */
export function getRequestCallsign(req) {
  const header = req.headers.get(ADMIN_HEADER);
  if (header) return header.trim();
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get('admin_callsign');
    return q ? q.trim() : null;
  } catch {
    return null;
  }
}

/** Reads the bearer token the client sent, from the Authorization header. */
function getRequestToken(req) {
  const header = req.headers.get('authorization') || '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  return token || null;
}

/** Reads the HttpOnly admin session cookie from the request. */
function getSessionCookie(req) {
  try {
    const cookieVal = req.cookies?.get?.(ADMIN_SESSION_COOKIE)?.value;
    if (cookieVal) return cookieVal.trim();
  } catch {
    // fall through to raw Cookie header parsing
  }
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === ADMIN_SESSION_COOKIE) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Verifies the caller has a valid HMAC-signed admin session (from cookie or
 * Authorization Bearer token) AND that the callsign still exists in `admins`.
 * Returns the admin record ({ callsign, name, role }) or null.
 */
export async function requireAdmin(req, supabase) {
  const headerCallsign = getRequestCallsign(req);
  const bearerToken = getRequestToken(req);
  const cookieToken = getSessionCookie(req);

  const verified =
    verifyAdminSessionToken(bearerToken) || verifyAdminSessionToken(cookieToken);

  if (verified?.callsign) {
    if (headerCallsign && headerCallsign !== verified.callsign) {
      return null;
    }
    const { data, error } = await supabase
      .from('admins')
      .select('callsign, name, role')
      .eq('callsign', verified.callsign)
      .maybeSingle();

    if (error || !data) return null;
    return data;
  }

  return null;
}
