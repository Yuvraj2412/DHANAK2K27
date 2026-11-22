'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Award, X, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '@/lib/supabaseClient';

const DISMISS_STORAGE_KEY = 'dhanak_cert_notif_dismissed_v1';

/**
 * Floating homepage notification shown after an admin releases certificates:
 *  - Signed-in users with ≥1 released certificate matched by DHN-ID get a
 *    personalized notification linking straight to /profile#certificates.
 *  - Signed-out visitors see a general notice when ≥1 workshop has released
 *    certificates, prompting them to sign in and visit their Profile.
 *  - Signed-in users who do NOT have a released certificate see nothing.
 */
export default function CertificateNotification() {
  const { user, loading: authLoading } = useAuth();
  const [notice, setNotice] = useState(null); // { mode: 'personal' | 'public', titles: string[], fingerprint: string }
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    let active = true;

    (async () => {
      try {
        if (user?.id) {
          const { data: sessionData } = await supabase.auth.getSession();
          const token = sessionData?.session?.access_token;
          if (!token) {
            if (active) setNotice(null);
            return;
          }

          const res = await fetch('/api/certificates/my', {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          });
          const json = await res.json().catch(() => ({}));
          const certs = Array.isArray(json?.certificates) ? json.certificates : [];

          if (!active) return;
          if (certs.length === 0) {
            setNotice(null);
            return;
          }

          const fingerprint =
            'personal:' +
            certs.map((c) => `${c.workshopId}:${c.releasedAt || ''}`).sort().join('|');
          const previouslyDismissed =
            typeof window !== 'undefined' &&
            window.localStorage.getItem(DISMISS_STORAGE_KEY) === fingerprint;

          setDismissed(previouslyDismissed);
          setNotice({
            mode: 'personal',
            titles: certs.map((c) => c.workshopTitle || c.workshopId),
            fingerprint,
          });
          return;
        }

        // Signed-out visitor: show general notice if any workshop certificates are released
        const res = await fetch('/api/certificates/status', { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        const released = Array.isArray(json?.releasedWorkshops) ? json.releasedWorkshops : [];

        if (!active) return;
        if (released.length === 0) {
          setNotice(null);
          return;
        }

        const fingerprint =
          'public:' +
          released.map((w) => `${w.workshopId}:${w.releasedAt || ''}`).sort().join('|');
        const previouslyDismissed =
          typeof window !== 'undefined' &&
          window.localStorage.getItem(DISMISS_STORAGE_KEY) === fingerprint;

        setDismissed(previouslyDismissed);
        setNotice({
          mode: 'public',
          titles: released.map((w) => w.workshopTitle || w.workshopId),
          fingerprint,
        });
      } catch {
        if (active) setNotice(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [user?.id, authLoading]);

  const handleDismiss = () => {
    setDismissed(true);
    if (notice?.fingerprint && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(DISMISS_STORAGE_KEY, notice.fingerprint);
      } catch {
        // ignore storage quota errors
      }
    }
  };

  if (!notice || dismissed) return null;

  const isPersonal = notice.mode === 'personal';
  const count = notice.titles.length;
  const firstTitle = notice.titles[0];

  return (
    <div className="safe-bottom fixed bottom-4 right-4 z-[160] flex flex-col items-end sm:bottom-6 sm:right-6">
      <AnimatePresence>
        <motion.div
          key={notice.fingerprint}
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.96 }}
          transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
          className="w-[calc(100vw-2rem)] max-w-xs sm:w-80 rounded-2xl border border-amber-400/35 bg-[#0d0a09]/98 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.85),0_0_30px_rgba(255,107,0,0.16)] backdrop-blur-md"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-amber-300">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              {isPersonal ? 'Certificate Ready' : 'Certificates Live'}
            </span>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss certificate notification"
              className="flex h-6 w-6 items-center justify-center rounded-full border border-white/15 text-white/50 hover:border-white/35 hover:text-white transition-colors"
            >
              <X size={12} />
            </button>
          </div>

          <div className="mb-3 flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-orange-500/35 bg-orange-500/15 text-amber-300">
              <Award size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white leading-snug">
                {isPersonal
                  ? count === 1
                    ? 'Your Certificate Is Available!'
                    : `${count} Certificates Are Available!`
                  : 'Workshop Certificates Released'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-white/65">
                {isPersonal ? (
                  count === 1 ? (
                    <>
                      Your certificate for <span className="text-amber-200 font-semibold">{firstTitle}</span> is
                      ready to download or print from your profile.
                    </>
                  ) : (
                    <>
                      Your certificates for <span className="text-amber-200 font-semibold">{firstTitle}</span>{' '}
                      and {count - 1} more workshop{count - 1 > 1 ? 's' : ''} are ready to download or print.
                    </>
                  )
                ) : count === 1 ? (
                  <>
                    Certificates for <span className="text-amber-200 font-semibold">{firstTitle}</span> are now
                    available. Sign in and visit your Profile to download or print yours.
                  </>
                ) : (
                  <>
                    Certificates for <span className="text-amber-200 font-semibold">{firstTitle}</span> and{' '}
                    {count - 1} more workshop{count - 1 > 1 ? 's' : ''} are now live. Sign in to check your Profile.
                  </>
                )}
              </p>
            </div>
          </div>

          <Link
            href={isPersonal ? '/profile#certificates' : '/login'}
            className="btn-primary w-full !min-h-[38px] !py-2 !text-[11px] flex items-center justify-center gap-1.5"
          >
            <span>{isPersonal ? 'Download / Print in Profile' : 'Sign In to Check Profile'}</span>
            <ArrowRight size={13} />
          </Link>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
