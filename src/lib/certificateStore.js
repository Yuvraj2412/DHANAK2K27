import { createServerSupabase } from '@/app/api/_supabase-server';

export const TEMPLATE_BUCKET = 'certificate-templates';
export const DATA_BUCKET = 'certificate-data';
const INDEX_PATH = 'index.json';

export const DEFAULT_CERT_LAYOUT = {
  nameX: 50,
  nameY: 50,
  fontSize: 64,
  fontColor: '#1A140E',
  fontFamily: 'Cinzel',
  fontWeight: '700',
  textTransform: 'none',
  showCollege: false,
  collegeX: 50,
  collegeY: 58,
  collegeFontSize: 28,
  collegeColor: '#4A4640',
  showCertId: false,
  certIdX: 50,
  certIdY: 92,
  certIdFontSize: 18,
  certIdColor: '#4A4640',
};

export function normalizeDhnId(raw) {
  if (!raw) return '';
  let s = String(raw).trim().toUpperCase().replace(/\s+/g, '');
  s = s.replace(/_/g, '-');
  if (/^DHN\d+$/.test(s)) {
    s = `DHN-${s.slice(3)}`;
  }
  return s;
}

export function sanitizeWorkshopId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
}

export function buildCertificateId(workshopId, dhnId) {
  const wsTag = sanitizeWorkshopId(workshopId)
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8)
    .toUpperCase() || 'WS';
  const dhnTag = normalizeDhnId(dhnId)
    .replace(/^DHN-?/, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(-8) || 'USER';
  return `CERT-DHN-${wsTag}-${dhnTag}`;
}

export function sanitizeLayout(raw = {}) {
  const clamp = (val, min, max, fallback) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const validFonts = new Set(['Cinzel', 'Space Grotesk', 'Georgia', 'Times New Roman', 'sans-serif']);
  const validTransforms = new Set(['none', 'uppercase', 'capitalize']);

  return {
    nameX: clamp(raw.nameX, 5, 95, DEFAULT_CERT_LAYOUT.nameX),
    nameY: clamp(raw.nameY, 5, 95, DEFAULT_CERT_LAYOUT.nameY),
    fontSize: clamp(raw.fontSize, 16, 160, DEFAULT_CERT_LAYOUT.fontSize),
    fontColor:
      typeof raw.fontColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.fontColor.trim())
        ? raw.fontColor.trim()
        : DEFAULT_CERT_LAYOUT.fontColor,
    fontFamily: validFonts.has(raw.fontFamily) ? raw.fontFamily : DEFAULT_CERT_LAYOUT.fontFamily,
    fontWeight: raw.fontWeight === '400' || raw.fontWeight === '600' || raw.fontWeight === '700'
      ? raw.fontWeight
      : DEFAULT_CERT_LAYOUT.fontWeight,
    textTransform: validTransforms.has(raw.textTransform)
      ? raw.textTransform
      : DEFAULT_CERT_LAYOUT.textTransform,
    showCollege: Boolean(raw.showCollege),
    collegeX: clamp(raw.collegeX, 5, 95, DEFAULT_CERT_LAYOUT.collegeX),
    collegeY: clamp(raw.collegeY, 5, 95, DEFAULT_CERT_LAYOUT.collegeY),
    collegeFontSize: clamp(raw.collegeFontSize, 12, 96, DEFAULT_CERT_LAYOUT.collegeFontSize),
    collegeColor:
      typeof raw.collegeColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.collegeColor.trim())
        ? raw.collegeColor.trim()
        : DEFAULT_CERT_LAYOUT.collegeColor,
    showCertId: Boolean(raw.showCertId),
    certIdX: clamp(raw.certIdX, 5, 95, DEFAULT_CERT_LAYOUT.certIdX),
    certIdY: clamp(raw.certIdY, 5, 95, DEFAULT_CERT_LAYOUT.certIdY),
    certIdFontSize: clamp(raw.certIdFontSize, 10, 48, DEFAULT_CERT_LAYOUT.certIdFontSize),
    certIdColor:
      typeof raw.certIdColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.certIdColor.trim())
        ? raw.certIdColor.trim()
        : DEFAULT_CERT_LAYOUT.certIdColor,
  };
}

let bucketsEnsured = false;

export async function ensureCertificateBuckets(supabase) {
  if (bucketsEnsured) return;
  const sb = supabase || createServerSupabase();
  const { data: list } = await sb.storage.listBuckets();
  const existing = new Set((list || []).map((b) => b.id));

  if (!existing.has(TEMPLATE_BUCKET)) {
    await sb.storage.createBucket(TEMPLATE_BUCKET, {
      public: true,
      fileSizeLimit: 10 * 1024 * 1024,
      allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    });
  }
  if (!existing.has(DATA_BUCKET)) {
    await sb.storage.createBucket(DATA_BUCKET, {
      public: false,
      fileSizeLimit: 10 * 1024 * 1024,
      allowedMimeTypes: ['application/json'],
    });
  }
  bucketsEnsured = true;
}

async function readJsonObject(supabase, path) {
  const { data, error } = await supabase.storage.from(DATA_BUCKET).download(path);
  if (error || !data) return null;
  try {
    const text = await data.text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function writeJsonObject(supabase, path, obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const { error } = await supabase.storage.from(DATA_BUCKET).upload(path, payload, {
    upsert: true,
    contentType: 'application/json',
    cacheControl: '0',
  });
  if (error) {
    throw new Error(error.message || `Failed to save ${path}`);
  }
}

export async function readCertificateIndex(supabase) {
  const sb = supabase || createServerSupabase();
  await ensureCertificateBuckets(sb);
  const data = await readJsonObject(sb, INDEX_PATH);
  if (!data || typeof data !== 'object' || !data.workshops || typeof data.workshops !== 'object') {
    return { workshops: {} };
  }
  return data;
}

export async function readWorkshopCertificateData(supabase, workshopId) {
  const sb = supabase || createServerSupabase();
  const safeId = sanitizeWorkshopId(workshopId);
  if (!safeId) return null;
  await ensureCertificateBuckets(sb);
  const raw = await readJsonObject(sb, `workshops/${safeId}.json`);
  if (!raw) return null;
  return {
    workshopId: safeId,
    workshopTitle: raw.workshopTitle || safeId,
    workshopDate: raw.workshopDate || '',
    templateUrl: raw.templateUrl || '',
    templatePath: raw.templatePath || '',
    layout: sanitizeLayout(raw.layout),
    isReleased: Boolean(raw.isReleased),
    releasedAt: raw.releasedAt || null,
    updatedAt: raw.updatedAt || null,
    updatedBy: raw.updatedBy || null,
    participants: Array.isArray(raw.participants) ? raw.participants : [],
  };
}

export async function saveWorkshopCertificateData(supabase, record) {
  const sb = supabase || createServerSupabase();
  const safeId = sanitizeWorkshopId(record.workshopId);
  if (!safeId) throw new Error('Invalid workshopId');
  await ensureCertificateBuckets(sb);

  const normalizedRecord = {
    workshopId: safeId,
    workshopTitle: String(record.workshopTitle || safeId).trim(),
    workshopDate: String(record.workshopDate || '').trim(),
    templateUrl: String(record.templateUrl || '').trim(),
    templatePath: String(record.templatePath || '').trim(),
    layout: sanitizeLayout(record.layout),
    isReleased: Boolean(record.isReleased),
    releasedAt: record.releasedAt || null,
    updatedAt: new Date().toISOString(),
    updatedBy: record.updatedBy || null,
    participants: Array.isArray(record.participants) ? record.participants : [],
  };

  await writeJsonObject(sb, `workshops/${safeId}.json`, normalizedRecord);

  // Sync lightweight summary index for fast homepage & profile lookups
  const index = await readCertificateIndex(sb);
  index.workshops[safeId] = {
    workshopId: safeId,
    workshopTitle: normalizedRecord.workshopTitle,
    workshopDate: normalizedRecord.workshopDate,
    templateUrl: normalizedRecord.templateUrl,
    templatePath: normalizedRecord.templatePath,
    isReleased: normalizedRecord.isReleased,
    releasedAt: normalizedRecord.releasedAt,
    participantCount: normalizedRecord.participants.length,
    updatedAt: normalizedRecord.updatedAt,
  };
  await writeJsonObject(sb, INDEX_PATH, index);

  return normalizedRecord;
}
