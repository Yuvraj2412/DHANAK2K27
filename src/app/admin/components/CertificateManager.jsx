'use client';

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  Award,
  Upload,
  Search,
  Download,
  Printer,
  Eye,
  FileSpreadsheet,
  CheckCircle2,
  Sliders,
  X,
  Trash2,
  Plus,
  Send,
  Lock,
  Image as ImageIcon,
  Save,
  Crosshair,
  AlertCircle,
  Users,
} from 'lucide-react';
import { DHANAK_WORKSHOPS } from '@/lib/dhanakWorkshops';
import {
  renderCustomTemplateCertificate,
  canvasToPngBytes,
  downloadCanvasAsPNG,
  printCanvasCertificate,
  DEFAULT_TEMPLATE_LAYOUT,
} from '@/lib/certificateGenerator';
import { createZipBlob } from '@/lib/zipBuilder';
import { downloadAsExcel } from '@/lib/exportExcel';

function normalizeDhnIdClient(raw) {
  if (!raw) return '';
  let s = String(raw).trim().toUpperCase().replace(/\s+/g, '');
  s = s.replace(/_/g, '-');
  if (/^DHN\d+$/.test(s)) {
    s = `DHN-${s.slice(3)}`;
  }
  return s;
}

function guessColumn(headers, patterns) {
  for (const regex of patterns) {
    const match = headers.find((h) => regex.test(h));
    if (match) return match;
  }
  return '';
}

/**
 * Downscales very large template images (> 3.5 MB) client-side before upload
 * so serverless body size limits (4.5 MB on Vercel) are never exceeded.
 */
async function prepareTemplateFile(file) {
  if (file.size <= 3.5 * 1024 * 1024) return file;
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 2400;
      const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * ratio);
      const h = Math.round(img.naturalHeight * ratio);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error('Could not optimize template image.'));
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.92
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read selected image file.'));
    };
    img.src = url;
  });
}

export default function CertificateManager({
  catalog = [],
  workshopIds = new Set(),
  session,
  getHeaders,
  pushToast,
}) {
  const [indexMap, setIndexMap] = useState({});
  const [selectedWorkshopId, setSelectedWorkshopId] = useState('');
  const [workshopData, setWorkshopData] = useState(null);
  const [loadingWorkshop, setLoadingWorkshop] = useState(false);
  const [layoutDraft, setLayoutDraft] = useState({ ...DEFAULT_TEMPLATE_LAYOUT });
  const [layoutDirty, setLayoutDirty] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [uploadingTemplate, setUploadingTemplate] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [sampleName, setSampleName] = useState('Aarav Sharma');
  const [sampleCollege, setSampleCollege] = useState('IIST Thiruvananthapuram');

  // Spreadsheet & website enrollment import state
  const [parsedSheet, setParsedSheet] = useState(null); // { filename, headers, rows }
  const [colMap, setColMap] = useState({ dhnId: '', name: '', college: '' });
  const [importMode, setImportMode] = useState('replace'); // 'replace' | 'merge'
  const [savingRoster, setSavingRoster] = useState(false);
  const [importingEnrolled, setImportingEnrolled] = useState(false);

  // Manual single-row add
  const [manualDhn, setManualDhn] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualCollege, setManualCollege] = useState('');
  const [addingManual, setAddingManual] = useState(false);

  // Participant table search & preview modal
  const [search, setSearch] = useState('');
  const [previewParticipant, setPreviewParticipant] = useState(null);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });

  const calibrationCanvasRef = useRef(null);
  const modalCanvasRef = useRef(null);
  const hiddenCanvasRef = useRef(null);
  const templateInputRef = useRef(null);
  const sheetInputRef = useRef(null);

  // Merge official DHANAK_WORKSHOPS + Supabase catalog workshops + any already configured workshops
  const workshops = useMemo(() => {
    const map = new Map();
    for (const w of DHANAK_WORKSHOPS) {
      map.set(String(w.id), {
        id: String(w.id),
        title: w.title,
        event_date: w.eventDate || 'Dhanak 2027',
      });
    }
    for (const item of catalog) {
      if (item.kind === 'workshop' || workshopIds.has(String(item.id))) {
        const id = String(item.id);
        const prev = map.get(id);
        map.set(id, {
          id,
          title: item.title || prev?.title || id,
          event_date: item.event_date || prev?.event_date || 'Dhanak 2027',
        });
      }
    }
    for (const [id, meta] of Object.entries(indexMap || {})) {
      if (!map.has(id)) {
        map.set(id, {
          id,
          title: meta.workshopTitle || id,
          event_date: meta.workshopDate || 'Dhanak 2027',
        });
      }
    }
    return Array.from(map.values());
  }, [catalog, workshopIds, indexMap]);

  const selectedWorkshop = useMemo(
    () => workshops.find((w) => w.id === selectedWorkshopId) || workshops[0] || null,
    [workshops, selectedWorkshopId]
  );

  const getHeadersRef = useRef(getHeaders);
  const pushToastRef = useRef(pushToast);
  useEffect(() => {
    getHeadersRef.current = getHeaders;
    pushToastRef.current = pushToast;
  });

  const buildHeaders = useCallback(
    (extra = {}) => {
      if (typeof getHeadersRef.current === 'function') return getHeadersRef.current(extra);
      return { 'x-admin-callsign': session?.callsign || '', ...extra };
    },
    [session?.callsign]
  );

  const notify = useCallback((msg, tone) => {
    pushToastRef.current?.(msg, tone);
  }, []);

  const loadIndex = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/certificates', {
        headers: buildHeaders(),
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setIndexMap(json.data || {});
      }
    } catch {
      // ignore transient error
    }
  }, [buildHeaders]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/admin/certificates', {
          headers: buildHeaders(),
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        if (active && res.ok && json.success) {
          setIndexMap(json.data || {});
        }
      } catch {
        // ignore transient error
      }
    })();
    return () => {
      active = false;
    };
  }, [buildHeaders]);

  const activeWorkshopId = selectedWorkshop?.id || '';

  useEffect(() => {
    if (!activeWorkshopId) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(
          `/api/admin/certificates?workshopId=${encodeURIComponent(activeWorkshopId)}`,
          {
            headers: buildHeaders(),
            cache: 'no-store',
          }
        );
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok || !json.success) {
          notify(json.message || 'Failed to load workshop certificate config.', 'error');
          setLoadingWorkshop(false);
          return;
        }
        const data = json.data;
        setWorkshopData(data);
        setLayoutDraft({ ...DEFAULT_TEMPLATE_LAYOUT, ...(data?.layout || {}) });
        setLayoutDirty(false);
        if (data?.participants?.length > 0) {
          setSampleName(data.participants[0].name || 'Aarav Sharma');
          setSampleCollege(data.participants[0].college || 'IIST Thiruvananthapuram');
        }
      } finally {
        if (active) setLoadingWorkshop(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeWorkshopId, buildHeaders, notify]);

  // Live render of the admin calibration preview canvas
  useEffect(() => {
    if (!workshopData?.templateUrl || !calibrationCanvasRef.current) return;
    let cancelled = false;
    renderCustomTemplateCertificate(calibrationCanvasRef.current, {
      templatePath: workshopData.templatePath,
      templateUrl: workshopData.templateUrl,
      participantName: sampleName,
      college: sampleCollege,
      certificateId: workshopData.participants?.[0]?.certificateId || 'CERT-DHN-SAMPLE-0001',
      layout: layoutDraft,
      showGuide,
    }).catch(() => {
      if (!cancelled) {
        notify('Could not preview template image.', 'error');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    workshopData?.templateUrl,
    workshopData?.templatePath,
    workshopData?.participants,
    sampleName,
    sampleCollege,
    layoutDraft,
    showGuide,
    notify,
  ]);

  // Live render of the single-participant preview modal
  useEffect(() => {
    if (!previewParticipant || !workshopData?.templateUrl || !modalCanvasRef.current) return;
    renderCustomTemplateCertificate(modalCanvasRef.current, {
      templatePath: workshopData.templatePath,
      templateUrl: workshopData.templateUrl,
      participantName: previewParticipant.name,
      college: previewParticipant.college,
      certificateId: previewParticipant.certificateId,
      layout: layoutDraft,
      showGuide: false,
    }).catch(() => {});
  }, [previewParticipant, workshopData?.templatePath, workshopData?.templateUrl, layoutDraft]);

  const updateLayoutField = (patch) => {
    setLayoutDraft((prev) => ({ ...prev, ...patch }));
    setLayoutDirty(true);
  };

  // Click anywhere on preview canvas to position the name anchor directly
  const handleCanvasClick = (e) => {
    const canvas = calibrationCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
    const yPct = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
    updateLayoutField({
      nameX: Math.min(95, Math.max(5, xPct)),
      nameY: Math.min(95, Math.max(5, yPct)),
    });
  };

  const handleTemplateUpload = async (e) => {
    const rawFile = e.target.files?.[0];
    e.target.value = '';
    if (!rawFile || !selectedWorkshop) return;

    setUploadingTemplate(true);
    try {
      const prepared = await prepareTemplateFile(rawFile);
      const fd = new FormData();
      fd.append('file', prepared);
      fd.append('workshopId', selectedWorkshop.id);
      fd.append('workshopTitle', selectedWorkshop.title);
      fd.append('workshopDate', selectedWorkshop.event_date);

      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: buildHeaders(),
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        pushToast?.(json.message || 'Template upload failed.', 'error');
        return;
      }
      setWorkshopData(json.data);
      setLayoutDraft({ ...DEFAULT_TEMPLATE_LAYOUT, ...(json.data?.layout || {}) });
      setLayoutDirty(false);
      await loadIndex();
      pushToast?.('Certificate template uploaded! Adjust name placement and click Save Layout.');
    } catch (err) {
      pushToast?.(err?.message || 'Could not upload template.', 'error');
    } finally {
      setUploadingTemplate(false);
    }
  };

  const handleSaveLayout = async () => {
    if (!selectedWorkshop) return;
    setSavingLayout(true);
    try {
      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'save_layout',
          workshopId: selectedWorkshop.id,
          workshopTitle: selectedWorkshop.title,
          workshopDate: selectedWorkshop.event_date,
          layout: layoutDraft,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        pushToast?.(json.message || 'Failed to save layout.', 'error');
        return;
      }
      setWorkshopData(json.data);
      setLayoutDirty(false);
      pushToast?.('Template layout saved.');
    } finally {
      setSavingLayout(false);
    }
  };

  // Parse .xlsx / .xls / .csv spreadsheet from Google Forms / Google Sheets
  const handleSpreadsheetSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        pushToast?.('The spreadsheet has no sheets.', 'error');
        return;
      }
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
      if (!rows.length) {
        pushToast?.('The spreadsheet is empty.', 'error');
        return;
      }
      const headers = Object.keys(rows[0]).filter((h) => h && !h.startsWith('__EMPTY'));
      if (!headers.length) {
        pushToast?.('Could not read column headers from the spreadsheet.', 'error');
        return;
      }

      const guessedDhn = guessColumn(headers, [
        /dhn[\s_-]*id/i,
        /unique[\s_-]*code/i,
        /attendee[\s_-]*id/i,
        /registration[\s_-]*id/i,
        /dhn/i,
      ]);
      const guessedName = guessColumn(headers, [
        /^(full\s*)?name$/i,
        /participant[\s_-]*name/i,
        /student[\s_-]*name/i,
        /your[\s_-]*name/i,
        /name/i,
      ]);
      const guessedCollege = guessColumn(headers, [
        /college/i,
        /institution/i,
        /university/i,
        /school/i,
        /organization/i,
      ]);

      setColMap({
        dhnId: guessedDhn || headers[0] || '',
        name: guessedName,
        college: guessedCollege,
      });
      setParsedSheet({ filename: file.name, headers, rows });
    } catch (err) {
      pushToast?.(err?.message || 'Could not parse spreadsheet file.', 'error');
    }
  };

  const mappedPreviewRows = useMemo(() => {
    if (!parsedSheet || !colMap.dhnId) return [];
    const seen = new Map();
    for (const r of parsedSheet.rows) {
      const dhnId = normalizeDhnIdClient(r[colMap.dhnId]);
      if (!dhnId) continue;
      seen.set(dhnId, {
        dhnId,
        name: colMap.name ? String(r[colMap.name] || '').trim() : '',
        college: colMap.college ? String(r[colMap.college] || '').trim() : '',
      });
    }
    return Array.from(seen.values());
  }, [parsedSheet, colMap]);

  const handleSaveRoster = async () => {
    if (!selectedWorkshop || mappedPreviewRows.length === 0) return;
    setSavingRoster(true);
    try {
      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'upload_roster',
          workshopId: selectedWorkshop.id,
          workshopTitle: selectedWorkshop.title,
          workshopDate: selectedWorkshop.event_date,
          mode: importMode,
          participants: mappedPreviewRows,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        pushToast?.(json.message || 'Failed to save participant roster.', 'error');
        return;
      }
      setWorkshopData(json.data);
      setParsedSheet(null);
      if (json.data?.participants?.length > 0) {
        setSampleName(json.data.participants[0].name || sampleName);
        setSampleCollege(json.data.participants[0].college || sampleCollege);
      }
      await loadIndex();
      pushToast?.(
        `Saved ${json.meta?.totalParticipants ?? json.data.participants.length} participant(s) (${json.meta?.matchedProfiles ?? 0} matched existing profiles).`
      );
    } finally {
      setSavingRoster(false);
    }
  };

  const handleImportEnrolled = async () => {
    if (!selectedWorkshop) return;
    const hasExisting = (workshopData?.participants?.length || 0) > 0;
    const confirmMsg = hasExisting
      ? `Import all paid website-enrolled participants for "${selectedWorkshop.title}"?\n\nExisting roster rows will be kept and deduplicated by DHN-ID.`
      : `Import all paid website-enrolled participants for "${selectedWorkshop.title}" directly from Supabase registrations?`;
    if (!confirm(confirmMsg)) return;

    setImportingEnrolled(true);
    try {
      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'import_registered',
          workshopId: selectedWorkshop.id,
          workshopTitle: selectedWorkshop.title,
          workshopDate: selectedWorkshop.event_date,
          mode: 'merge',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        pushToast?.(json.message || 'Could not import website enrollments.', 'error');
        return;
      }
      setWorkshopData(json.data);
      if (json.data?.participants?.length > 0) {
        setSampleName(json.data.participants[0].name || sampleName);
        setSampleCollege(json.data.participants[0].college || sampleCollege);
      }
      await loadIndex();
      const skipped = json.meta?.skippedMissingDhn || 0;
      pushToast?.(
        `Imported ${json.meta?.importedCount ?? 0} enrolled participant(s) (${json.meta?.totalParticipants ?? json.data.participants.length} total in roster${skipped ? `, ${skipped} skipped without DHN-ID` : ''}).`
      );
    } finally {
      setImportingEnrolled(false);
    }
  };

  const handleAddManual = async (e) => {
    e.preventDefault();
    const dhnId = normalizeDhnIdClient(manualDhn);
    if (!dhnId || !selectedWorkshop) return;
    setAddingManual(true);
    try {
      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'add_participant',
          workshopId: selectedWorkshop.id,
          workshopTitle: selectedWorkshop.title,
          workshopDate: selectedWorkshop.event_date,
          dhnId,
          name: manualName.trim(),
          college: manualCollege.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        pushToast?.(json.message || 'Could not add participant.', 'error');
        return;
      }
      setWorkshopData(json.data);
      setManualDhn('');
      setManualName('');
      setManualCollege('');
      await loadIndex();
      pushToast?.(`Added ${dhnId}.`);
    } finally {
      setAddingManual(false);
    }
  };

  const handleRemoveParticipant = async (dhnId) => {
    if (!selectedWorkshop) return;
    const res = await fetch('/api/admin/certificates', {
      method: 'POST',
      headers: buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'remove_participant',
        workshopId: selectedWorkshop.id,
        dhnId,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success) {
      setWorkshopData(json.data);
      await loadIndex();
      pushToast?.(`Removed ${dhnId}.`);
    } else {
      pushToast?.(json.message || 'Failed to remove participant.', 'error');
    }
  };

  const handleToggleRelease = async (nextRelease) => {
    if (!selectedWorkshop || !workshopData) return;
    if (layoutDirty) {
      await handleSaveLayout();
    }
    const count = workshopData.participants?.length || 0;
    const msg = nextRelease
      ? `Release certificates for "${selectedWorkshop.title}" to ${count} participant(s)?\n\nEligible users will immediately see it in their Profile and get a floating notification on the homepage.`
      : `Hold / unrelease certificates for "${selectedWorkshop.title}"? Users will no longer see it on their Profile or homepage until released again.`;
    if (!confirm(msg)) return;

    setReleasing(true);
    try {
      const res = await fetch('/api/admin/certificates', {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'set_release',
          workshopId: selectedWorkshop.id,
          workshopTitle: selectedWorkshop.title,
          workshopDate: selectedWorkshop.event_date,
          isReleased: nextRelease,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        if (json.alreadyReleased && json.data) {
          setWorkshopData(json.data);
          await loadIndex();
        }
        pushToast?.(json.message || 'Could not update release status.', 'error');
        return;
      }
      setWorkshopData(json.data);
      await loadIndex();
      pushToast?.(
        nextRelease
          ? `Certificates RELEASED for ${selectedWorkshop.title}!`
          : `Certificates held back for ${selectedWorkshop.title}.`
      );
    } finally {
      setReleasing(false);
    }
  };

  const participants = useMemo(
    () => (Array.isArray(workshopData?.participants) ? workshopData.participants : []),
    [workshopData]
  );
  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return participants;
    return participants.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.dhnId || '').toLowerCase().includes(q) ||
        (p.college || '').toLowerCase().includes(q) ||
        (p.certificateId || '').toLowerCase().includes(q)
    );
  }, [participants, search]);

  const handleExportExcel = () => {
    if (!filteredParticipants.length) return;
    const rows = filteredParticipants.map((p, idx) => ({
      'S.No': idx + 1,
      'DHN-ID': p.dhnId,
      'Participant Name': p.name,
      College: p.college || '',
      'Certificate ID': p.certificateId || '',
      Workshop: selectedWorkshop?.title || '',
    }));
    downloadAsExcel(rows, `Certificates_${selectedWorkshop?.id || 'roster'}.xlsx`, 'Certificates');
  };

  const handleBulkDownload = async () => {
    if (!workshopData?.templateUrl || filteredParticipants.length === 0) return;
    const total = filteredParticipants.length;
    if (
      !confirm(
        `Generate and download all ${total} certificate PNG(s) as a single ZIP file onto your computer?`
      )
    ) {
      return;
    }
    setBulkDownloading(true);
    setBulkProgress({ done: 0, total });
    try {
      const canvas = hiddenCanvasRef.current || document.createElement('canvas');
      const entries = [];
      for (let i = 0; i < filteredParticipants.length; i += 1) {
        const p = filteredParticipants[i];
        await renderCustomTemplateCertificate(canvas, {
          templatePath: workshopData.templatePath,
          templateUrl: workshopData.templateUrl,
          participantName: p.name,
          college: p.college,
          certificateId: p.certificateId,
          layout: layoutDraft,
          showGuide: false,
        });
        const pngBytes = await canvasToPngBytes(canvas);
        const safeName = (p.name || p.dhnId || 'Participant').replace(/[^a-zA-Z0-9_-]/g, '_');
        entries.push({
          name: `Certificate_${safeName}_${p.dhnId}.png`,
          data: pngBytes,
        });
        setBulkProgress({ done: i + 1, total });
        // Yield briefly so the browser stays responsive and paints progress
        await new Promise((r) => setTimeout(r, 10));
      }

      const zipBlob = createZipBlob(entries);
      const url = URL.createObjectURL(zipBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Certificates_${selectedWorkshop?.id || 'workshop'}_${entries.length}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      pushToast?.(`Downloaded ZIP with ${entries.length} certificate(s) to your computer.`);
    } catch (err) {
      pushToast?.(err?.message || 'Failed to generate certificate ZIP archive.', 'error');
    } finally {
      setBulkDownloading(false);
      setBulkProgress({ done: 0, total: 0 });
    }
  };

  const canRelease = Boolean(workshopData?.templateUrl) && participants.length > 0;
  const isReleased = Boolean(workshopData?.isReleased);

  return (
    <div className="space-y-6">
      {/* ── Top Bar: Workshop Selector + Release Status ── */}
      <div className="glass-card rounded-2xl border border-orange-500/25 p-5 bg-gradient-to-r from-orange-500/[0.08] via-amber-500/[0.03] to-transparent">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[260px]">
            <div className="flex items-center gap-2 mb-1.5">
              <Award className="text-orange-400" size={18} />
              <h2 className="text-lg font-bold text-white tracking-tight">
                Workshop Certificate Release Manager
              </h2>
            </div>
            <p className="text-xs text-white/60 leading-relaxed">
              1) Upload your custom PNG/JPG template &amp; place the name · 2) Import enrolled website
              participants or upload a spreadsheet (matched by{' '}
              <span className="text-amber-300 font-mono">DHN-ID</span>) · 3) Download all certificates as a{' '}
              <span className="text-amber-300 font-semibold">.zip</span> to your PC or click{' '}
              <span className="text-emerald-300 font-semibold">Release</span> so eligible users see it in
              their Profile.
            </p>
          </div>

          <div className="w-full sm:w-auto sm:min-w-[300px]">
            <label className="block text-[10px] uppercase font-bold tracking-[0.2em] text-white/45 mb-1.5">
              Select Workshop
            </label>
            <select
              value={selectedWorkshop?.id || ''}
              onChange={(e) => {
                setSelectedWorkshopId(e.target.value);
                setParsedSheet(null);
                setSearch('');
                setLoadingWorkshop(true);
              }}
              className="w-full rounded-xl border border-white/15 bg-black/60 px-3.5 py-2.5 text-xs text-white font-semibold outline-none focus:border-orange-500/60"
            >
              {workshops.map((w) => {
                const info = indexMap?.[w.id];
                const tag = info?.isReleased
                  ? ` · RELEASED (${info.participantCount || 0})`
                  : info?.participantCount
                  ? ` · DRAFT (${info.participantCount})`
                  : '';
                return (
                  <option key={w.id} value={w.id}>
                    {w.title}
                    {tag}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </div>

      {loadingWorkshop ? (
        <div className="glass-card rounded-2xl border border-white/10 p-10 text-center text-sm text-white/45">
          Loading workshop certificate configuration…
        </div>
      ) : (
        <>
          {/* ── Step 3 Banner (Release Action Card — always easy to reach) ── */}
          <div
            className={`rounded-2xl border p-5 flex flex-wrap items-center justify-between gap-4 ${
              isReleased
                ? 'border-emerald-500/40 bg-emerald-500/[0.08]'
                : 'border-white/15 bg-white/[0.02]'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {isReleased ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                    <CheckCircle2 size={12} /> Live &amp; Released
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-300">
                    <Lock size={11} /> Draft (Hidden from Users)
                  </span>
                )}
                <span className="text-xs font-semibold text-white">
                  {selectedWorkshop?.title}
                </span>
              </div>
              <p className="text-xs text-white/55">
                {isReleased ? (
                  <>
                    Live for <strong className="text-white">{participants.length}</strong> participant(s)
                    {workshopData?.releasedAt
                      ? ` · Released ${new Date(workshopData.releasedAt).toLocaleString()}`
                      : ''}
                    {workshopData?.updatedBy ? ` by ${workshopData.updatedBy}` : ''}.
                    Eligible users see it in their Profile &amp; receive the homepage notification.
                  </>
                ) : canRelease ? (
                  <>
                    Ready to release to <strong className="text-white">{participants.length}</strong>{' '}
                    participant(s). Press Release when you&apos;ve verified the template preview below.
                  </>
                ) : (
                  <>
                    Checklist before release:{' '}
                    <span className={workshopData?.templateUrl ? 'text-emerald-400' : 'text-amber-300'}>
                      {workshopData?.templateUrl ? '✓ Template uploaded' : '○ Upload PNG/JPG template'}
                    </span>{' '}
                    ·{' '}
                    <span className={participants.length > 0 ? 'text-emerald-400' : 'text-amber-300'}>
                      {participants.length > 0
                        ? `✓ ${participants.length} participant(s) uploaded`
                        : '○ Upload DHN-ID spreadsheet'}
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              {isReleased ? (
                <button
                  type="button"
                  disabled={releasing}
                  onClick={() => handleToggleRelease(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-red-200 hover:bg-red-500/25 disabled:opacity-50"
                >
                  <Lock size={14} />
                  {releasing ? 'Updating…' : 'Hold / Unrelease'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canRelease || releasing}
                  onClick={() => handleToggleRelease(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-5 py-2.5 text-xs font-black uppercase tracking-wider text-black shadow-lg hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Send size={14} />
                  {releasing ? 'Releasing…' : 'Release Certificates'}
                </button>
              )}
            </div>
          </div>

          {/* ── Step 1: Custom Certificate Template Image & Name Placement ── */}
          <div className="glass-card rounded-2xl border border-white/10 p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <ImageIcon size={15} className="text-orange-400" />
                  Step 1 · Custom Certificate Template (PNG / JPG) &amp; Name Placement
                </h3>
                <p className="text-xs text-white/50 mt-0.5">
                  Upload your blank certificate design image, then click anywhere on the preview (or use the
                  sliders) to position the participant&apos;s name.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={templateInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleTemplateUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingTemplate}
                  onClick={() => templateInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/40 bg-orange-500/10 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-orange-500/20 disabled:opacity-50"
                >
                  <Upload size={14} />
                  {uploadingTemplate
                    ? 'Uploading…'
                    : workshopData?.templateUrl
                    ? 'Replace Template Image'
                    : 'Upload Template (PNG/JPG)'}
                </button>
                {workshopData?.templateUrl && (
                  <button
                    type="button"
                    disabled={savingLayout || !layoutDirty}
                    onClick={handleSaveLayout}
                    className="btn-primary inline-flex items-center gap-1.5 !min-h-[36px] !px-4 !py-2 !text-xs disabled:opacity-40"
                  >
                    <Save size={13} />
                    {savingLayout ? 'Saving…' : layoutDirty ? 'Save Layout *' : 'Layout Saved'}
                  </button>
                )}
              </div>
            </div>

            {!workshopData?.templateUrl ? (
              <div
                onClick={() => templateInputRef.current?.click()}
                className="cursor-pointer rounded-2xl border border-dashed border-orange-500/35 bg-orange-500/[0.03] p-10 text-center hover:border-orange-400/60 hover:bg-orange-500/[0.06] transition-colors"
              >
                <Upload size={28} className="mx-auto mb-2.5 text-orange-400" />
                <p className="text-sm font-semibold text-white">
                  Click to upload custom certificate template (PNG or JPG)
                </p>
                <p className="mt-1 text-xs text-white/45">
                  Leave the participant name area blank on your image — the website overlays each
                  participant&apos;s name automatically.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Interactive Live Preview Canvas */}
                <div className="lg:col-span-8 space-y-2">
                  <div className="relative rounded-xl overflow-hidden border border-white/15 bg-black/70 shadow-2xl">
                    <canvas
                      ref={calibrationCanvasRef}
                      onClick={handleCanvasClick}
                      title="Click anywhere on the certificate to place the Participant Name"
                      className="w-full h-auto block cursor-crosshair"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/45">
                    <span className="inline-flex items-center gap-1.5">
                      <Crosshair size={12} className="text-orange-400" />
                      Tip: Click directly on the blank name line in the image to move the name instantly.
                    </span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showGuide}
                        onChange={(e) => setShowGuide(e.target.checked)}
                        className="accent-orange-500"
                      />
                      Show alignment crosshair
                    </label>
                  </div>
                </div>

                {/* Placement & Typography Controls */}
                <div className="lg:col-span-4 space-y-4 rounded-xl border border-white/10 bg-black/40 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                    <Sliders size={13} /> Name Placement &amp; Style
                  </div>

                  <div>
                    <label className="block text-[10px] uppercase font-bold tracking-wider text-white/45 mb-1">
                      Preview Sample Name
                    </label>
                    <input
                      type="text"
                      value={sampleName}
                      onChange={(e) => setSampleName(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-white outline-none focus:border-orange-500/50"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[10px] uppercase text-white/45 mb-1">
                        <span>X Position</span>
                        <span className="font-mono text-amber-300">{layoutDraft.nameX}%</span>
                      </div>
                      <input
                        type="range"
                        min="5"
                        max="95"
                        step="0.5"
                        value={layoutDraft.nameX}
                        onChange={(e) => updateLayoutField({ nameX: Number(e.target.value) })}
                        className="w-full accent-orange-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[10px] uppercase text-white/45 mb-1">
                        <span>Y Position</span>
                        <span className="font-mono text-amber-300">{layoutDraft.nameY}%</span>
                      </div>
                      <input
                        type="range"
                        min="5"
                        max="95"
                        step="0.5"
                        value={layoutDraft.nameY}
                        onChange={(e) => updateLayoutField({ nameY: Number(e.target.value) })}
                        className="w-full accent-orange-500"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[10px] uppercase text-white/45 mb-1">
                      <span>Font Size</span>
                      <span className="font-mono text-amber-300">{layoutDraft.fontSize}px</span>
                    </div>
                    <input
                      type="range"
                      min="20"
                      max="140"
                      step="1"
                      value={layoutDraft.fontSize}
                      onChange={(e) => updateLayoutField({ fontSize: Number(e.target.value) })}
                      className="w-full accent-orange-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] uppercase text-white/45 mb-1">Font</label>
                      <select
                        value={layoutDraft.fontFamily}
                        onChange={(e) => updateLayoutField({ fontFamily: e.target.value })}
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="Cinzel">Cinzel (Serif)</option>
                        <option value="Georgia">Georgia (Classic)</option>
                        <option value="Times New Roman">Times New Roman</option>
                        <option value="Space Grotesk">Space Grotesk</option>
                        <option value="sans-serif">Clean Sans</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase text-white/45 mb-1">Text Color</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={layoutDraft.fontColor}
                          onChange={(e) => updateLayoutField({ fontColor: e.target.value })}
                          className="h-8 w-10 rounded cursor-pointer border border-white/20 bg-transparent"
                        />
                        <input
                          type="text"
                          value={layoutDraft.fontColor}
                          onChange={(e) => updateLayoutField({ fontColor: e.target.value })}
                          className="w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 font-mono text-[11px] text-white outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] uppercase text-white/45 mb-1">Weight</label>
                      <select
                        value={layoutDraft.fontWeight}
                        onChange={(e) => updateLayoutField({ fontWeight: e.target.value })}
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="700">Bold</option>
                        <option value="600">Semi-Bold</option>
                        <option value="400">Regular</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase text-white/45 mb-1">Text Case</label>
                      <select
                        value={layoutDraft.textTransform}
                        onChange={(e) => updateLayoutField({ textTransform: e.target.value })}
                        className="w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="none">As Written</option>
                        <option value="uppercase">UPPERCASE</option>
                        <option value="capitalize">Title Case</option>
                      </select>
                    </div>
                  </div>

                  {/* Optional Extra Fields */}
                  <div className="pt-2 border-t border-white/10 space-y-2.5">
                    <label className="flex items-center gap-2 text-xs text-white/75 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={layoutDraft.showCollege}
                        onChange={(e) => updateLayoutField({ showCollege: e.target.checked })}
                        className="accent-orange-500"
                      />
                      Also print College / Institution
                    </label>
                    {layoutDraft.showCollege && (
                      <div className="grid grid-cols-3 gap-2 pl-5">
                        <div>
                          <span className="text-[10px] text-white/40">Y: {layoutDraft.collegeY}%</span>
                          <input
                            type="range"
                            min="5"
                            max="95"
                            step="0.5"
                            value={layoutDraft.collegeY}
                            onChange={(e) => updateLayoutField({ collegeY: Number(e.target.value) })}
                            className="w-full accent-orange-500"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-white/40">Size: {layoutDraft.collegeFontSize}</span>
                          <input
                            type="range"
                            min="14"
                            max="64"
                            value={layoutDraft.collegeFontSize}
                            onChange={(e) => updateLayoutField({ collegeFontSize: Number(e.target.value) })}
                            className="w-full accent-orange-500"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-white/40 block">Color</span>
                          <input
                            type="color"
                            value={layoutDraft.collegeColor}
                            onChange={(e) => updateLayoutField({ collegeColor: e.target.value })}
                            className="h-6 w-full rounded border border-white/20 bg-transparent"
                          />
                        </div>
                      </div>
                    )}

                    <label className="flex items-center gap-2 text-xs text-white/75 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={layoutDraft.showCertId}
                        onChange={(e) => updateLayoutField({ showCertId: e.target.checked })}
                        className="accent-orange-500"
                      />
                      Also print Certificate ID
                    </label>
                    {layoutDraft.showCertId && (
                      <div className="grid grid-cols-3 gap-2 pl-5">
                        <div>
                          <span className="text-[10px] text-white/40">X: {layoutDraft.certIdX}%</span>
                          <input
                            type="range"
                            min="5"
                            max="95"
                            step="0.5"
                            value={layoutDraft.certIdX}
                            onChange={(e) => updateLayoutField({ certIdX: Number(e.target.value) })}
                            className="w-full accent-orange-500"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-white/40">Y: {layoutDraft.certIdY}%</span>
                          <input
                            type="range"
                            min="5"
                            max="95"
                            step="0.5"
                            value={layoutDraft.certIdY}
                            onChange={(e) => updateLayoutField({ certIdY: Number(e.target.value) })}
                            className="w-full accent-orange-500"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-white/40 block">Color</span>
                          <input
                            type="color"
                            value={layoutDraft.certIdColor}
                            onChange={(e) => updateLayoutField({ certIdColor: e.target.value })}
                            className="h-6 w-full rounded border border-white/20 bg-transparent"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ── Step 2: Participant Roster (Website Enrolled or Spreadsheet) ── */}
          <div className="glass-card rounded-2xl border border-white/10 p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <FileSpreadsheet size={15} className="text-emerald-400" />
                  Step 2 · Participant Roster (Website Enrolled or Spreadsheet · DHN-ID Matched)
                </h3>
                <p className="text-xs text-white/50 mt-0.5">
                  Import participants who already registered for this workshop on the website, or upload a
                  spreadsheet (<span className="font-mono text-white/70">.xlsx</span> /{' '}
                  <span className="font-mono text-white/70">.csv</span>). Matched strictly by{' '}
                  <span className="font-mono text-amber-300">DHN-ID</span>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={importingEnrolled}
                  onClick={handleImportEnrolled}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <Users size={14} />
                  {importingEnrolled ? 'Importing Enrolled…' : 'Import Website Enrolled'}
                </button>
                <input
                  ref={sheetInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleSpreadsheetSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => sheetInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  <Upload size={14} />
                  Upload Spreadsheet (.xlsx / .csv)
                </button>
                {participants.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportExcel}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-white/80 hover:text-white"
                    >
                      <FileSpreadsheet size={13} className="text-emerald-400" />
                      Export Excel
                    </button>
                    {workshopData?.templateUrl && (
                      <button
                        type="button"
                        disabled={bulkDownloading}
                        onClick={handleBulkDownload}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/40 bg-orange-500/15 px-3.5 py-2 text-xs font-bold text-amber-200 hover:bg-orange-500/25 disabled:opacity-50"
                      >
                        <Download size={13} />
                        {bulkDownloading
                          ? `Packing ZIP (${bulkProgress.done}/${bulkProgress.total})…`
                          : `Download All (.zip · ${filteredParticipants.length})`}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Spreadsheet Column Mapper & Confirm Box */}
            {parsedSheet && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.06] p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-emerald-300">
                      Loaded spreadsheet: {parsedSheet.filename} ({parsedSheet.rows.length} rows)
                    </p>
                    <p className="text-[11px] text-white/60">
                      Confirm which columns hold DHN-ID and Participant Name, then click Save Roster.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setParsedSheet(null)}
                    className="p-1 text-white/50 hover:text-white"
                    aria-label="Cancel import"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-amber-300 mb-1">
                      DHN-ID Column *
                    </label>
                    <select
                      value={colMap.dhnId}
                      onChange={(e) => setColMap((prev) => ({ ...prev, dhnId: e.target.value }))}
                      className="w-full rounded-lg border border-white/20 bg-black/60 px-2.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="">-- Select column --</option>
                      {parsedSheet.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-white/60 mb-1">
                      Participant Name Column (optional)
                    </label>
                    <select
                      value={colMap.name}
                      onChange={(e) => setColMap((prev) => ({ ...prev, name: e.target.value }))}
                      className="w-full rounded-lg border border-white/20 bg-black/60 px-2.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="">(Auto-fill from Profile)</option>
                      {parsedSheet.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase font-bold text-white/60 mb-1">
                      College Column (optional)
                    </label>
                    <select
                      value={colMap.college}
                      onChange={(e) => setColMap((prev) => ({ ...prev, college: e.target.value }))}
                      className="w-full rounded-lg border border-white/20 bg-black/60 px-2.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="">(Auto-fill from Profile)</option>
                      {parsedSheet.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-white/75">
                    <span>
                      Parsed <strong className="text-emerald-300">{mappedPreviewRows.length}</strong> unique
                      DHN-IDs
                    </span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="importMode"
                        checked={importMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                        className="accent-orange-500"
                      />
                      Replace existing list
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="importMode"
                        checked={importMode === 'merge'}
                        onChange={() => setImportMode('merge')}
                        className="accent-orange-500"
                      />
                      Merge / append
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={savingRoster || mappedPreviewRows.length === 0}
                    onClick={handleSaveRoster}
                    className="btn-primary !min-h-[38px] !px-5 !py-2 !text-xs disabled:opacity-40"
                  >
                    {savingRoster ? 'Saving Roster…' : `Save ${mappedPreviewRows.length} Participant(s)`}
                  </button>
                </div>
              </div>
            )}

            {/* Quick Single-Participant Add + Search */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/35"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search saved participants by DHN-ID or Name…"
                  className="w-full rounded-xl border border-white/15 bg-black/40 pl-9 pr-3 py-2 text-xs text-white placeholder-white/35 outline-none focus:border-orange-500/50"
                />
              </div>
              <form onSubmit={handleAddManual} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={manualDhn}
                  onChange={(e) => setManualDhn(e.target.value.toUpperCase())}
                  placeholder="DHN-123456"
                  className="w-32 rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white placeholder-white/35 outline-none focus:border-orange-500/50"
                />
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Name (optional)"
                  className="w-36 rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white placeholder-white/35 outline-none focus:border-orange-500/50"
                />
                <button
                  type="submit"
                  disabled={!manualDhn.trim() || addingManual}
                  className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-white/80 hover:border-orange-400/50 hover:text-amber-300 disabled:opacity-40"
                >
                  <Plus size={13} /> Add
                </button>
              </form>
            </div>

            {/* Saved Participants Table */}
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 bg-white/[0.02] text-[10px] font-bold uppercase tracking-wider text-white/45">
                  <tr>
                    <th className="px-4 py-3">DHN-ID</th>
                    <th className="px-4 py-3">Participant Name</th>
                    <th className="px-4 py-3">College</th>
                    <th className="px-4 py-3">Profile Sync</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-white/80">
                  {filteredParticipants.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-white/40">
                        {participants.length === 0
                          ? 'No participants uploaded for this workshop yet. Upload a Google Forms .xlsx / .csv file above.'
                          : 'No participants match your search.'}
                      </td>
                    </tr>
                  ) : (
                    filteredParticipants.map((p) => (
                      <tr key={p.dhnId} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-mono text-amber-300">{p.dhnId}</td>
                        <td className="px-4 py-3 font-semibold text-white">{p.name}</td>
                        <td className="px-4 py-3 text-white/60 max-w-[200px] truncate">
                          {p.college || '—'}
                        </td>
                        <td className="px-4 py-3">
                          {p.profileMatched ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                              <CheckCircle2 size={12} /> Matched
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-white/45"
                              title="Will automatically link as soon as a user with this DHN-ID signs in"
                            >
                              <AlertCircle size={12} /> By DHN-ID
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!workshopData?.templateUrl}
                              onClick={() => setPreviewParticipant(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-orange-500/35 bg-orange-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-orange-500/20 disabled:opacity-40"
                            >
                              <Eye size={12} /> Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveParticipant(p.dhnId)}
                              className="rounded-lg border border-white/10 p-1.5 text-white/40 hover:border-red-400/50 hover:text-red-300"
                              title="Remove participant"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <canvas ref={hiddenCanvasRef} className="hidden" />

      {/* ── Individual Certificate Preview Modal ── */}
      {previewParticipant && workshopData?.templateUrl && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setPreviewParticipant(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-4xl rounded-2xl border border-orange-500/30 bg-[#0C0A09] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-amber-300">
                  {previewParticipant.dhnId} · {previewParticipant.certificateId}
                </p>
                <h4 className="text-base font-bold text-white">{previewParticipant.name}</h4>
              </div>
              <button
                type="button"
                onClick={() => setPreviewParticipant(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/70 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="rounded-xl overflow-hidden border border-white/15 bg-black/60">
              <canvas ref={modalCanvasRef} className="w-full h-auto block max-h-[68vh] object-contain" />
            </div>

            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  if (!modalCanvasRef.current) return;
                  const safeName = (previewParticipant.name || previewParticipant.dhnId).replace(
                    /[^a-zA-Z0-9_-]/g,
                    '_'
                  );
                  downloadCanvasAsPNG(
                    modalCanvasRef.current,
                    `Certificate_${safeName}_${previewParticipant.dhnId}.png`
                  );
                }}
                className="btn-primary inline-flex items-center gap-1.5 !min-h-[38px] !px-4 !py-2 !text-xs"
              >
                <Download size={14} /> Download PNG
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!modalCanvasRef.current) return;
                  printCanvasCertificate(
                    modalCanvasRef.current,
                    `${previewParticipant.name} - ${selectedWorkshop?.title || 'Certificate'}`
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/5 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                <Printer size={14} /> Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
