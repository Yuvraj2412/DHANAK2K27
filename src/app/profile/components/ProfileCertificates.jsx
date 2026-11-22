'use client';

import { useEffect, useRef, useState } from 'react';
import { Award, Download, Printer, Eye, X, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import {
  renderCustomTemplateCertificate,
  downloadCanvasAsPNG,
  printCanvasCertificate,
} from '@/lib/certificateGenerator';
import useBodyScrollLock from '../../hooks/useBodyScrollLock';

function CertificateCard({ cert, onPreview }) {
  const canvasRef = useRef(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    let active = true;
    renderCustomTemplateCertificate(canvasRef.current, {
      templatePath: cert.templatePath,
      templateUrl: cert.templateUrl,
      participantName: cert.participantName,
      college: cert.college,
      certificateId: cert.certificateId,
      layout: cert.layout,
      showGuide: false,
    })
      .then(() => {
        if (active) setRendered(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cert]);

  const handleDownload = () => {
    if (!canvasRef.current) return;
    const safeName = (cert.participantName || cert.dhnId || 'Participant').replace(
      /[^a-zA-Z0-9_-]/g,
      '_'
    );
    downloadCanvasAsPNG(canvasRef.current, `Certificate_${safeName}_${cert.workshopId}.png`);
  };

  const handlePrint = () => {
    if (!canvasRef.current) return;
    printCanvasCertificate(
      canvasRef.current,
      `${cert.participantName} - ${cert.workshopTitle} Certificate`
    );
  };

  return (
    <div className="relative overflow-hidden rounded-2xl border border-amber-500/30 bg-[#0C0A09]/95 p-4 shadow-[0_15px_40px_rgba(0,0,0,0.85)] space-y-3.5">
      <div
        onClick={() => onPreview(cert)}
        className="group relative cursor-pointer overflow-hidden rounded-xl border border-white/10 bg-black/60"
      >
        <canvas ref={canvasRef} className="w-full h-auto block" />
        {!rendered && (
          <div className="aspect-[16/11] w-full animate-pulse bg-white/5 flex items-center justify-center text-xs text-white/35">
            Rendering certificate…
          </div>
        )}
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-black/80 px-3.5 py-1.5 text-xs font-semibold text-amber-200">
            <Eye size={13} /> View Full Size
          </span>
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            <CheckCircle2 size={11} /> Released
          </span>
          <span className="font-mono text-[10px] text-amber-300/80 truncate">{cert.dhnId}</span>
        </div>
        <h3 className="text-sm font-bold text-white leading-snug">{cert.workshopTitle}</h3>
        <p className="text-xs text-white/55">
          Awarded to <span className="text-white/90 font-medium">{cert.participantName}</span>
        </p>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          disabled={!rendered}
          onClick={handleDownload}
          className="btn-primary flex-1 !min-h-[38px] !px-3 !py-2 !text-[11px] flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <Download size={13} /> Download PNG
        </button>
        <button
          type="button"
          disabled={!rendered}
          onClick={handlePrint}
          className="btn-secondary !min-h-[38px] !px-3 !py-2 !text-[11px] flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <Printer size={13} /> Print / PDF
        </button>
      </div>
    </div>
  );
}

function CertificatePreviewModal({ cert, onClose }) {
  useBodyScrollLock(true);
  const canvasRef = useRef(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    let active = true;
    renderCustomTemplateCertificate(canvasRef.current, {
      templatePath: cert.templatePath,
      templateUrl: cert.templateUrl,
      participantName: cert.participantName,
      college: cert.college,
      certificateId: cert.certificateId,
      layout: cert.layout,
      showGuide: false,
    })
      .then(() => {
        if (active) setRendered(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cert]);

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl rounded-2xl border border-amber-500/35 bg-[#0C0A09] p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-amber-300">
              {cert.dhnId} · {cert.certificateId}
            </p>
            <h3 className="text-base font-bold text-white">{cert.workshopTitle}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close certificate preview"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 text-white/70 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-white/15 bg-black/60">
          <canvas ref={canvasRef} className="w-full h-auto block max-h-[68vh] object-contain" />
        </div>

        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            disabled={!rendered}
            onClick={() => {
              if (!canvasRef.current) return;
              const safeName = (cert.participantName || cert.dhnId || 'Participant').replace(
                /[^a-zA-Z0-9_-]/g,
                '_'
              );
              downloadCanvasAsPNG(canvasRef.current, `Certificate_${safeName}_${cert.workshopId}.png`);
            }}
            className="btn-primary !min-h-[40px] !px-5 !py-2 !text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download size={14} /> Download High-Res PNG
          </button>
          <button
            type="button"
            disabled={!rendered}
            onClick={() => {
              if (!canvasRef.current) return;
              printCanvasCertificate(
                canvasRef.current,
                `${cert.participantName} - ${cert.workshopTitle} Certificate`
              );
            }}
            className="btn-secondary !min-h-[40px] !px-5 !py-2 !text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Printer size={14} /> Print / Save as PDF
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ProfileCertificates({ userId, uniqueCode }) {
  const [certificates, setCertificates] = useState([]);
  const [previewCert, setPreviewCert] = useState(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        if (!token) return;
        const res = await fetch('/api/certificates/my', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        const json = await res.json().catch(() => ({}));
        if (active && json?.success && Array.isArray(json.certificates)) {
          setCertificates(json.certificates);
        }
      } catch {
        // ignore transient network failure
      }
    })();
    return () => {
      active = false;
    };
  }, [userId, uniqueCode]);

  const visibleCertificates = userId ? certificates : [];
  if (visibleCertificates.length === 0) return null;

  return (
    <div id="certificates" className="mb-12 scroll-mt-28">
      <div className="mb-4 flex items-center gap-2">
        <Award size={15} className="text-amber-400" />
        <h2 className="text-[11px] font-black uppercase tracking-[0.25em] text-amber-300">
          Your Certificates ({visibleCertificates.length})
        </h2>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        {visibleCertificates.map((cert) => (
          <CertificateCard
            key={`${cert.workshopId}-${cert.dhnId}`}
            cert={cert}
            onPreview={setPreviewCert}
          />
        ))}
      </div>

      {previewCert && (
        <CertificatePreviewModal cert={previewCert} onClose={() => setPreviewCert(null)} />
      )}
    </div>
  );
}
