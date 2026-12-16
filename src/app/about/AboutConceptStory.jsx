'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  RotateCcw,
  Calendar,
  Clock,
  Flame,
  ChevronRight,
  X,
} from 'lucide-react';

const THEME_VIDEO_ID = 'lWAYh32TWLg';
const THEME_VIDEO_DURATION_FALLBACK = 136;

let ytApiPromise = null;
function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') prev();
      resolve(window.YT);
    };
    const existing = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Inline chromeless 4:3 (1440x1080) YouTube IFrame API player that plays
 * directly in place of the Hero Phoenix artwork (no full-screen backdrop modal),
 * clipping YouTube's title/channel bar and bottom watermark outside the 4:3 frame.
 */
function ThemeRevealInlinePlayer({ onClose }) {
  const stageRef = useRef(null);
  const playerMountRef = useRef(null);
  const playerRef = useRef(null);

  const [playerState, setPlayerState] = useState('loading'); // loading | playing | paused | ended
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(THEME_VIDEO_DURATION_FALLBACK);
  const durationRef = useRef(THEME_VIDEO_DURATION_FALLBACK);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Close inline player cleanly on Escape (without locking page scroll)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (playerState !== 'playing') return;
    const id = setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== 'function') return;
      setCurrentTime(p.getCurrentTime() || 0);
      const d = p.getDuration?.();
      if (d && d > 0) {
        durationRef.current = d;
        setDuration(d);
      }
    }, 250);
    return () => clearInterval(id);
  }, [playerState]);

  useEffect(() => {
    let cancelled = false;

    loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !YT?.Player || !playerMountRef.current) return;
      const hostNode = document.createElement('div');
      hostNode.className = 'w-full h-full';
      playerMountRef.current.innerHTML = '';
      playerMountRef.current.appendChild(hostNode);

      playerRef.current = new YT.Player(hostNode, {
        host: 'https://www.youtube-nocookie.com',
        videoId: THEME_VIDEO_ID,
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          controls: 0,
          rel: 0,
          modestbranding: 1,
          iv_load_policy: 3,
          fs: 0,
          disablekb: 1,
          playsinline: 1,
          cc_load_policy: 0,
          origin:
            typeof window !== 'undefined' ? window.location.origin : undefined,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            const d = e.target.getDuration?.();
            if (d && d > 0) {
              durationRef.current = d;
              setDuration(d);
            }
            e.target.playVideo();
          },
          onStateChange: (e) => {
            if (cancelled) return;
            const st = e.data;
            if (st === YT.PlayerState.PLAYING) {
              setPlayerState('playing');
            } else if (st === YT.PlayerState.PAUSED) {
              setPlayerState('paused');
            } else if (st === YT.PlayerState.ENDED) {
              setPlayerState('ended');
              setCurrentTime(durationRef.current);
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
      try {
        playerRef.current?.destroy?.();
      } catch {
        // ignore teardown errors
      }
      playerRef.current = null;
    };
  }, []);

  const handleTogglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (playerState === 'playing') {
      p.pauseVideo?.();
    } else if (playerState === 'ended') {
      p.seekTo?.(0, true);
      p.playVideo?.();
    } else {
      p.playVideo?.();
    }
  }, [playerState]);

  const handleToggleMute = useCallback(
    (e) => {
      e.stopPropagation();
      const p = playerRef.current;
      if (!p) return;
      if (muted) {
        p.unMute?.();
        setMuted(false);
      } else {
        p.mute?.();
        setMuted(true);
      }
    },
    [muted]
  );

  const handleSeek = useCallback(
    (e) => {
      e.stopPropagation();
      const p = playerRef.current;
      if (!p || !duration) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const target = ratio * duration;
      p.seekTo?.(target, true);
      setCurrentTime(target);
      if (playerState === 'ended') {
        p.playVideo?.();
      }
    },
    [duration, playerState]
  );

  const handleToggleFullscreen = useCallback((e) => {
    e.stopPropagation();
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen?.();
    } else {
      el.requestFullscreen?.();
    }
  }, []);

  const progressPct =
    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const showPausedVeil = playerState === 'paused' || playerState === 'ended';

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      className="relative w-full max-w-[540px] rounded-2xl border border-amber-400/35 bg-[#0A0806]/95 p-2.5 shadow-[0_24px_80px_rgba(0,0,0,0.92),0_0_40px_rgba(255,107,0,0.18)] backdrop-blur-md"
    >
      {/* Close button floating cleanly at top-right */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close video and return to Phoenix artwork"
        className="absolute -right-2.5 -top-2.5 z-30 flex h-8 w-8 items-center justify-center rounded-full border border-amber-300/45 bg-[#0C0907] text-amber-100 shadow-[0_4px_16px_rgba(0,0,0,0.9)] transition-colors hover:border-amber-200 hover:bg-amber-500/25 hover:text-white cursor-pointer"
      >
        <X className="h-4 w-4" />
      </button>

      {/* Trimmed 4:3 Chromeless Viewport */}
      <div
        ref={stageRef}
        className={`group relative flex w-full items-center justify-center bg-black ${
          isFullscreen ? 'h-screen w-screen' : 'rounded-xl'
        }`}
      >
        <div
          onClick={handleTogglePlay}
          role="button"
          tabIndex={0}
          aria-label={
            playerState === 'playing'
              ? 'Pause theme reveal'
              : 'Play theme reveal'
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleTogglePlay();
            }
          }}
          className={`relative aspect-[4/3] overflow-hidden rounded-xl border border-white/10 bg-black cursor-pointer select-none ${
            isFullscreen
              ? 'w-full max-h-screen max-w-[calc(100vh*4/3)]'
              : 'w-full'
          }`}
        >
          {/* Vertical overscan clips YouTube's title bar & watermark outside 4:3 */}
          <div
            ref={playerMountRef}
            className="pointer-events-none absolute left-0 w-full [&_iframe]:h-full [&_iframe]:w-full"
            style={{
              top: '-76px',
              height: 'calc(100% + 152px)',
            }}
          />

          {/* Loading state */}
          {playerState === 'loading' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#060504]">
              <span className="h-8 w-8 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
              <span className="mt-3 font-mono text-[10px] uppercase tracking-[0.24em] text-amber-200/80">
                Loading Theme Reveal…
              </span>
            </div>
          )}

          {/* Paused / Ended Cover */}
          {showPausedVeil && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/65 backdrop-blur-[2px]">
              <div className="flex h-14 w-14 items-center justify-center rounded-full border border-amber-400/60 bg-black/80 text-amber-300 shadow-[0_0_28px_rgba(255,107,0,0.45)] transition-transform duration-200 hover:scale-110">
                {playerState === 'ended' ? (
                  <RotateCcw className="h-5 w-5" />
                ) : (
                  <Play className="h-6 w-6 fill-amber-300 translate-x-0.5" />
                )}
              </div>
              <span className="mt-2.5 font-mono text-[10px] uppercase tracking-[0.24em] text-amber-200/90">
                {playerState === 'ended' ? 'Replay Theme Reveal' : 'Resume'}
              </span>
            </div>
          )}

          {/* Custom Dhanak Controls */}
          {playerState !== 'loading' && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3.5 pb-3 pt-6 transition-opacity duration-300 ${
                playerState === 'playing'
                  ? 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                  : 'opacity-100'
              }`}
            >
              <div
                onClick={handleSeek}
                className="mb-2.5 h-1.5 w-full cursor-pointer overflow-hidden rounded-full bg-white/20"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400 transition-[width] duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-white/90">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    aria-label={playerState === 'playing' ? 'Pause' : 'Play'}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 hover:bg-amber-400/25 hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    {playerState === 'playing' ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current translate-x-[1px]" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={muted ? 'Unmute' : 'Mute'}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 hover:bg-amber-400/25 hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    {muted ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>

                  <span className="font-mono text-[10px] tracking-wider text-white/75">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 hover:bg-amber-400/25 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

const STORY_CHAPTERS = [
  {
    index: '01',
    title: 'The Golden Age',
    summary: 'A world in harmony, where the Phoenix brought hope.',
    detail:
      'Before the sky was shrouded in ash, the Great Phoenix soared above lush green valleys—a beacon of warmth, life, and unbroken hope.',
    image: '/assets/about-story/story-01-golden-age.jpg',
    alt: 'The Golden Age — painted lush valleys and soaring Phoenix',
    lightText: false,
  },
  {
    index: '02',
    title: 'The Fall',
    summary: 'Greed divided mankind, and darkness spread.',
    detail:
      'Greed took root in human hearts; brother turned against brother, rivers withered into dust, and nature wept beneath the flames of war.',
    image: '/assets/about-story/story-02-the-fall.jpg',
    alt: 'The Fall — painted battlefields and rising smoke',
    lightText: false,
  },
  {
    index: '03',
    title: 'The Descent',
    summary: "The Phoenix heard the world's cries.",
    detail:
      'To protect a crumbling earth, the Great Phoenix unleashed its wings of holy flame and descended into the storm to burn away division.',
    image: '/assets/about-story/story-03-the-descent.jpg',
    alt: 'The Descent — blazing Phoenix diving through stormy skies',
    lightText: true,
  },
  {
    index: '04',
    title: 'The Rebirth',
    summary: 'And from the ashes, a united tomorrow.',
    detail:
      'From the embers rises Dhanak 2027—where 50+ colleges gather at IIST Valiamala to reclaim fire as music, dance, cinema, and shared art.',
    image: '/assets/about-story/story-04-the-rebirth.jpg',
    alt: 'The Rebirth — golden sunrise over a reborn valley and citadel',
    lightText: true,
  },
];

const KEY_PILLARS = [
  {
    label: 'Main Stage Flagships',
    detail: 'Group Dance, Battle of Bands, Fashion Show & Pro-Nites',
  },
  {
    label: '27 Cultural & Online Events',
    detail: 'Performing arts, fine arts, cinema, literature & esports',
  },
  {
    label: '8 Official Workshops',
    detail: 'UAVs, CubeSat, Launch Vehicle, Deep RL, RoverVision & more',
  },
  {
    label: 'Student-Built Legacy',
    detail: 'Run wholly by IIST students in Valiamala since 2008',
  },
];

export default function AboutConceptStory() {
  const [videoOpen, setVideoOpen] = useState(false);
  const [activeChapter, setActiveChapter] = useState(null);

  return (
    <div className="relative z-10 min-h-screen overflow-hidden bg-[#070504] text-white">
      {/* Subtle atmospheric ember glow along the lower canyon edges */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-[radial-gradient(ellipse_75%_55%_at_50%_100%,rgba(255,95,15,0.16),transparent_72%)]"
      />

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 1: FULL-BLEED CINEMATIC PHOENIX HERO
          ═══════════════════════════════════════════════════════════════════════ */}
      <section className="relative z-10 min-h-[520px] lg:min-h-[580px] flex items-center pt-24 pb-16 sm:pt-28 sm:pb-20 overflow-hidden">
        {/* Full-bleed painted Phoenix backdrop (dims softly when video plays inline on the right) */}
        <div
          className={`pointer-events-none absolute inset-0 z-0 overflow-hidden transition-opacity duration-500 ${
            videoOpen ? 'opacity-20' : 'opacity-100'
          }`}
        >
          <Image
            src="/assets/about-story/hero-phoenix.jpg"
            alt="Dhanak 2027 — Ember from Ashes Phoenix Artwork"
            fill
            priority
            fetchPriority="high"
            sizes="100vw"
            quality={75}
            className="object-cover object-[74%_40%] sm:object-[66%_35%]"
          />
          {/* Deep obsidian vignette on left & bottom for razor-sharp text contrast */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#070504] via-[#070504]/78 via-42% to-transparent"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#070504] via-[#070504]/15 via-30% to-[#070504]/55"
          />
        </div>

        <div className="relative z-10 mx-auto w-full max-w-7xl px-5 sm:px-8 lg:px-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center">
            {/* Left Copy Column */}
            <div className="lg:col-span-6 space-y-5">
              {/* Eyebrow with luminous amber flare */}
              <div className="flex items-center gap-3">
                <span className="relative flex h-[2px] w-10 items-center bg-gradient-to-r from-transparent via-amber-400 to-amber-200">
                  <span className="absolute right-0 h-1.5 w-1.5 rounded-full bg-amber-200 shadow-[0_0_10px_#FFB800]" />
                </span>
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.34em] text-amber-300/90">
                  About Dhanak
                </span>
              </div>

              {/* Display Title: EMBER FROM ASHES */}
              <h1
                className="text-4xl sm:text-5xl lg:text-[3.35rem] font-bold tracking-[0.04em] leading-[1.05]"
                style={{ fontFamily: 'var(--font-cinzel), serif' }}
              >
                <span className="bg-gradient-to-r from-[#FF7A00] via-[#FFB800] to-[#FFE2A8] bg-clip-text text-transparent drop-shadow-[0_4px_24px_rgba(255,107,0,0.45)]">
                  EMBER
                </span>{' '}
                <span className="text-[#FFF6EA] drop-shadow-[0_4px_20px_rgba(0,0,0,0.95)]">
                  FROM ASHES
                </span>
              </h1>

              {/* Editorial Story Paragraph */}
              <p className="max-w-lg text-sm sm:text-[15px] leading-[1.78] text-neutral-200/95 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
                Dhanak 2027 — the annual cultural festival of the Indian Institute of Space Science and Technology (IIST), Valiamala — turns India&apos;s premier space campus into a stage rising under the theme{' '}
                <span className="border-b border-amber-400/55 pb-0.5 text-amber-100">
                  Ember from Ashes
                </span>
                . Rooted in our reveal mythos of the Great Phoenix descending in holy flame to shield a fractured, war-scorched world, this edition celebrates fire reclaimed: warmth over conflict, unity over division, and art rising unbroken from the ashes.
              </p>

              {/* CTA Row: Know More + Mobile Play Theme Reveal button */}
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <a
                  href="#our-story"
                  className="group relative inline-flex min-h-[42px] items-center gap-3 rounded-full border border-amber-400/50 bg-[#120C08]/85 px-7 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.24em] text-amber-100 shadow-[0_0_28px_rgba(255,107,0,0.22)] backdrop-blur-md transition-all duration-300 hover:border-amber-300 hover:bg-amber-500/20 hover:text-white"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -left-2.5 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-amber-300 shadow-[0_0_16px_4px_rgba(255,140,0,0.9)]"
                  />
                  <span>Know More</span>
                  <span
                    aria-hidden="true"
                    className="transition-transform duration-200 group-hover:translate-x-1"
                  >
                    →
                  </span>
                </a>

                {/* Mobile / Tablet compact play trigger (hidden once inline video is open) */}
                {!videoOpen && (
                  <button
                    type="button"
                    onClick={() => setVideoOpen(true)}
                    className="inline-flex lg:hidden min-h-[42px] items-center gap-2.5 rounded-full border border-white/20 bg-black/70 px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-white/90 backdrop-blur-md transition-colors hover:border-amber-400/60 hover:text-amber-200 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                    <span>Play Theme Reveal · 2:16</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right Column: Phoenix Play Trigger -> swaps inline into the 4:3 Theme Reveal Video */}
            <div className="lg:col-span-6 flex items-center justify-center lg:justify-end">
              <AnimatePresence mode="wait">
                {videoOpen ? (
                  <ThemeRevealInlinePlayer
                    key="inline-video"
                    onClose={() => setVideoOpen(false)}
                  />
                ) : (
                  <motion.div
                    key="play-trigger"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="hidden lg:flex w-full justify-end items-end self-end pt-36 pb-2"
                  >
                    <button
                      type="button"
                      onClick={() => setVideoOpen(true)}
                      className="group flex flex-col items-center gap-3 text-center cursor-pointer focus:outline-none"
                      aria-label="Play the Dhanak 2027 theme reveal video (2 minutes 16 seconds)"
                    >
                      <span
                        className="text-[15px] italic tracking-wide text-amber-100/95 drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)] transition-colors group-hover:text-amber-200"
                        style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                      >
                        &ldquo;Play the theme reveal&rdquo;
                      </span>

                      <span className="relative flex h-14 w-14 items-center justify-center rounded-full border border-amber-300/70 bg-black/65 text-amber-100 shadow-[0_0_32px_rgba(255,120,0,0.4)] backdrop-blur-md transition-all duration-300 group-hover:scale-110 group-hover:border-amber-200 group-hover:bg-amber-500/20 group-hover:shadow-[0_0_46px_rgba(255,140,0,0.68)]">
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 rounded-full border border-amber-400/40 animate-ping opacity-35"
                        />
                        <Play className="h-5 w-5 fill-amber-100 translate-x-0.5 transition-colors group-hover:fill-amber-200" />
                      </span>

                      <span className="font-mono text-xs tracking-[0.2em] text-amber-200/85">
                        2:16
                      </span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 2: FLOATING "DHANAK 2027 · AT A GLANCE" GLASS RIBBON
          ═══════════════════════════════════════════════════════════════════════ */}
      <section
        aria-label="Dhanak 2027 At a Glance"
        className="relative z-20 mx-auto -mt-6 sm:-mt-8 max-w-7xl px-5 sm:px-8 lg:px-10"
      >
        <div className="rounded-2xl border border-amber-400/25 bg-[#0D0A08]/92 px-5 py-4 sm:px-8 sm:py-5 shadow-[0_24px_70px_rgba(0,0,0,0.92)] backdrop-blur-md">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-5 lg:gap-0 items-center lg:divide-x lg:divide-white/10">
            {/* Brand Title Block */}
            <div className="lg:col-span-2 lg:pr-5">
              <p
                className="text-lg sm:text-xl font-bold tracking-[0.08em] text-amber-200 leading-tight"
                style={{ fontFamily: 'var(--font-cinzel), serif' }}
              >
                DHANAK
                <span className="block text-amber-100/95">2027</span>
              </p>
              <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.28em] text-amber-300/70">
                At a Glance
              </p>
            </div>

            {/* Metric 1: 2008 */}
            <div className="flex items-center gap-3.5 lg:col-span-2 lg:px-5">
              <Calendar className="h-6 w-6 shrink-0 text-amber-300/80" strokeWidth={1.5} />
              <div>
                <p
                  className="text-lg font-bold tracking-wide text-white"
                  style={{ fontFamily: 'var(--font-cinzel), serif' }}
                >
                  2008
                </p>
                <p className="text-[11px] text-neutral-300">IIST&apos;s Cultural Legacy</p>
              </div>
            </div>

            {/* Metric 2: 4 Days */}
            <div className="flex items-center gap-3.5 lg:col-span-3 lg:px-5">
              <Clock className="h-6 w-6 shrink-0 text-amber-300/80" strokeWidth={1.5} />
              <div>
                <p
                  className="text-lg font-bold tracking-wide text-white"
                  style={{ fontFamily: 'var(--font-cinzel), serif' }}
                >
                  4 DAYS
                </p>
                <p className="text-[11px] text-neutral-300">27 Events · 8 Workshops</p>
              </div>
            </div>

            {/* Metric 3: 2027 Theme */}
            <div className="flex items-center gap-3.5 lg:col-span-2 lg:px-5">
              <Flame className="h-6 w-6 shrink-0 text-orange-400" strokeWidth={1.6} />
              <div>
                <p
                  className="text-lg font-bold tracking-wide text-white"
                  style={{ fontFamily: 'var(--font-cinzel), serif' }}
                >
                  2027
                </p>
                <p className="text-[11px] text-amber-200/90">Ember from Ashes</p>
              </div>
            </div>

            {/* Editorial Pull-Quote */}
            <div className="flex items-center gap-3.5 sm:col-span-2 lg:col-span-3 lg:pl-6">
              <span
                aria-hidden="true"
                className="hidden sm:block h-[1px] w-10 shrink-0 bg-gradient-to-r from-transparent via-amber-400 to-amber-200"
              />
              <p
                className="text-[13px] italic leading-relaxed text-amber-100/90"
                style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
              >
                A festival that turns struggles into stories, and ashes into art.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 3: "OUR STORY" — 4-CHAPTER ILLUSTRATED STORYBOARD
          ═══════════════════════════════════════════════════════════════════════ */}
      <section
        id="our-story"
        aria-label="Our Story — Ember from Ashes Chapters"
        className="relative z-10 mx-auto max-w-7xl px-5 sm:px-8 lg:px-10 py-12 sm:py-16"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center">
          {/* Left Narrative Column with Vertical Ember Star-Flare Rule */}
          <div className="lg:col-span-3 relative pl-6 sm:pl-7 space-y-4">
            {/* Vertical glowing ember line + 4-point star flare */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-1 bottom-1 w-[1px] bg-gradient-to-b from-transparent via-amber-400/70 to-transparent"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-[5px] top-12 h-2.5 w-2.5 rotate-45 bg-amber-200 shadow-[0_0_16px_4px_rgba(255,155,40,0.85)]"
            />

            <h2
              className="text-xl sm:text-2xl font-bold uppercase tracking-[0.22em] text-[#FFF4E4] leading-snug"
              style={{ fontFamily: 'var(--font-cinzel), serif' }}
            >
              Our
              <span className="block">Story</span>
            </h2>

            <p className="text-xs sm:text-[13px] leading-relaxed text-neutral-300">
              From a golden age to a world in flames, and finally, to a renewed tomorrow —{' '}
              <span className="text-amber-100">Ember from Ashes</span> is a journey of hope, resilience, and rebirth.
            </p>

            <div className="pt-1">
              <Link
                href="/events"
                className="group inline-flex min-h-[40px] items-center gap-2.5 rounded-full border border-amber-400/45 bg-amber-500/10 px-5 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-200 transition-all duration-200 hover:border-amber-300 hover:bg-amber-500/20 hover:text-white"
              >
                <span>Explore the Journey</span>
                <span
                  aria-hidden="true"
                  className="transition-transform duration-200 group-hover:translate-x-1"
                >
                  →
                </span>
              </Link>
            </div>
          </div>

          {/* 4 Illustrated Story Cards with Amber Chevrons */}
          <div className="lg:col-span-9">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5 xl:gap-6">
              {STORY_CHAPTERS.map((chapter, idx) => {
                const isExpanded = activeChapter === chapter.index;
                return (
                  <div key={chapter.index} className="relative flex items-center">
                    <motion.button
                      type="button"
                      onClick={() =>
                        setActiveChapter(isExpanded ? null : chapter.index)
                      }
                      initial={{ opacity: 0, y: 16 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ duration: 0.45, delay: idx * 0.08 }}
                      className="group relative flex flex-col items-start justify-start w-full aspect-[1/1.12] min-h-[245px] overflow-hidden rounded-2xl border border-amber-300/30 bg-[#120C08] text-left shadow-[0_18px_48px_rgba(0,0,0,0.85)] transition-all duration-300 hover:-translate-y-1 hover:border-amber-300/65 hover:shadow-[0_24px_60px_rgba(255,107,0,0.22)] cursor-pointer"
                    >
                      {/* Painted Storyboard Artwork */}
                      <Image
                        src={chapter.image}
                        alt={chapter.alt}
                        fill
                        sizes="(max-width: 640px) 100vw, (max-width: 1280px) 46vw, 240px"
                        quality={75}
                        className="object-cover object-bottom transition-transform duration-700 ease-out group-hover:scale-105"
                      />

                      {/* Subtle top scrim tailored to light-parchment (01/02) vs dark-ember (03/04) cards */}
                      <div
                        aria-hidden="true"
                        className={
                          chapter.lightText
                            ? 'absolute inset-0 bg-gradient-to-b from-black/75 via-black/25 via-45% to-black/15'
                            : 'absolute inset-0 bg-gradient-to-b from-[#F5E6C8]/85 via-[#EAD0A2]/25 via-42% to-transparent'
                        }
                      />

                      {/* Top-Left Chapter Typography (pinned cleanly inside open sky zone) */}
                      <div className="relative z-10 w-full p-4 sm:p-4.5 space-y-1">
                        <p
                          className={`text-base font-bold tracking-wider ${
                            chapter.lightText
                              ? 'text-amber-300'
                              : 'text-[#3B210E]'
                          }`}
                          style={{ fontFamily: 'var(--font-cinzel), serif' }}
                        >
                          {chapter.index}
                        </p>
                        <h3
                          className={`text-[15px] font-bold leading-snug ${
                            chapter.lightText
                              ? 'text-[#FFF7EC]'
                              : 'text-[#1E1208]'
                          }`}
                          style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                        >
                          {chapter.title}
                        </h3>
                        <p
                          className={`text-[11.5px] leading-snug font-medium ${
                            chapter.lightText
                              ? 'text-neutral-200/95'
                              : 'text-[#2D1A0C]/90'
                          }`}
                        >
                          {isExpanded ? chapter.detail : chapter.summary}
                        </p>
                      </div>

                      {/* Subtle tap hint on bottom edge */}
                      <span
                        className={`absolute bottom-2.5 right-3 z-10 font-mono text-[9px] uppercase tracking-[0.2em] opacity-0 transition-opacity duration-200 group-hover:opacity-100 ${
                          chapter.lightText
                            ? 'text-amber-200/90'
                            : 'text-amber-100/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]'
                        }`}
                      >
                        {isExpanded ? 'Less' : 'Read chapter'}
                      </span>
                    </motion.button>

                    {/* Connecting Glowing Amber Chevron Between Cards (Desktop XL) */}
                    {idx < STORY_CHAPTERS.length - 1 && (
                      <ChevronRight
                        aria-hidden="true"
                        className="pointer-events-none hidden xl:block absolute -right-5 top-1/2 z-20 h-4 w-4 -translate-y-1/2 text-amber-400/80 drop-shadow-[0_0_8px_rgba(255,140,0,0.75)]"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 4: COMPACT 2027 FESTIVAL PILLARS & REGISTRATION LINKS
          ═══════════════════════════════════════════════════════════════════════ */}
      <section
        aria-label="What Awaits at Dhanak 2027"
        className="relative z-10 mx-auto max-w-7xl px-5 sm:px-8 lg:px-10 pb-20 sm:pb-24"
      >
        <div className="rounded-2xl border border-white/12 bg-[#0A0807]/95 p-6 sm:p-8 shadow-[0_18px_52px_rgba(0,0,0,0.88)] space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 border-b border-white/10 pb-6">
            {KEY_PILLARS.map((pillar) => (
              <div key={pillar.label} className="space-y-1">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.15em] text-amber-200">
                  {pillar.label}
                </p>
                <p className="text-xs leading-relaxed text-neutral-300">
                  {pillar.detail}
                </p>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="max-w-xl">
              <p className="text-sm text-neutral-200 leading-relaxed">
                &ldquo;From ash rises the ember—carried each year by students who balance orbital mechanics and avionics with music, film, literature, and design.&rdquo;
              </p>
              <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-400">
                Dhanak 2027 · Indian Institute of Space Science and Technology, Thiruvananthapuram
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                href="/events"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-200 hover:bg-amber-500/20 hover:border-amber-300/70 transition-colors"
              >
                <span>Explore Events</span>
                <span aria-hidden="true">→</span>
              </Link>
              <Link
                href="/workshop"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/15 px-4 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-white/80 hover:border-white/30 hover:text-white transition-colors"
              >
                <span>Workshops</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
