"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import ChunkyImage from "./components/ChunkyImage";

const CertificateNotification = dynamic(
  () => import("./components/CertificateNotification"),
  { ssr: false }
);

/**
 * Scroll-reactive ember background — intensity grows smoothly from 0.22 to 0.90
 * as the visitor scrolls down the page, using a zero-dependency passive scroll
 * listener instead of importing Framer Motion (~46 KiB gz) on the homepage.
 */
export function ScrollFireBg() {
  const bgRef = useRef(null);

  useEffect(() => {
    const el = bgRef.current;
    if (!el) return;
    let rafId = 0;

    const update = () => {
      rafId = 0;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const p = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      const opacity = p <= 0.5 ? 0.22 + (p / 0.5) * 0.33 : 0.55 + ((p - 0.5) / 0.5) * 0.35;
      el.style.opacity = opacity.toFixed(3);
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(update);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      ref={bgRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0"
      style={{
        opacity: 0.22,
        willChange: "opacity",
        background:
          "radial-gradient(ellipse 100% 70% at 50% 0%, rgba(255,110,0,0.38) 0%, #0C0A09 72%)",
      }}
    />
  );
}

const ABOUT_SLIDES = [
  {
    src: "/assets/about/slide-1.jpg",
    alt: "Live vocal & pro-nite musical performance at Dhanak",
    caption: "Live Vocals & Bands",
    positionClass: "object-[50%_18%]",
  },
  {
    src: "/assets/about/slide-2.jpg",
    alt: "Grand couture fashion show and runway choreography",
    caption: "Runway & Couture",
    positionClass: "object-[50%_22%]",
  },
  {
    src: "/assets/about/slide-3.jpg",
    alt: "Theatrical arts and stage performances under concert lighting",
    caption: "Stage & Theatre",
    positionClass: "object-[50%_40%]",
  },
  {
    src: "/assets/about/slide-4.jpg",
    alt: "Atmospheric concert night performance with spotlights",
    caption: "Pro-Nites & Arena",
    positionClass: "object-top",
  },
  {
    src: "/assets/about/slide-5.jpg",
    alt: "High-voltage group dance choreography and stage competition",
    caption: "Group Dance Championship",
    positionClass: "object-[50%_24%]",
  },
  {
    src: "/assets/about/slide-6.jpg",
    alt: "Traditional and dramatic classical fusion dance showcase",
    caption: "Classical & Folk Fusion",
    positionClass: "object-[50%_28%]",
  },
];

export function AboutSlideshow() {
  const [slideState, setSlideState] = useState(() => ({
    current: 0,
    mounted: [0],
  }));
  const [isPaused, setIsPaused] = useState(false);
  const { current, mounted } = slideState;

  useEffect(() => {
    if (isPaused) return;
    const timer = setInterval(() => {
      setSlideState((prev) => {
        const nextCurrent = (prev.current + 1) % ABOUT_SLIDES.length;
        const preloadNext = (nextCurrent + 1) % ABOUT_SLIDES.length;
        const mountedSet = new Set(prev.mounted);
        mountedSet.add(nextCurrent);
        mountedSet.add(preloadNext);
        return {
          current: nextCurrent,
          mounted: Array.from(mountedSet),
        };
      });
    }, 5000);
    return () => clearInterval(timer);
  }, [isPaused]);

  return (
    <div
      className="relative overflow-hidden rounded-xl border border-white/15 bg-[#090807] aspect-[4/3] sm:aspect-[16/11] lg:aspect-auto lg:h-full lg:min-h-[360px]"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      {ABOUT_SLIDES.map((slide, idx) =>
        mounted.includes(idx) ? (
          <div
            key={slide.src}
            className={`absolute inset-0 transition-opacity duration-700 ease-out ${
              idx === current ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
          >
            <ChunkyImage
              src={slide.src}
              alt={slide.alt}
              loading="lazy"
              targetWidth={828}
              className={`w-full h-full object-cover ${slide.positionClass || "object-top"}`}
            />
          </div>
        ) : null
      )}

      {/* Subtle top/bottom vignette for caption legibility */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent"
      />

      {/* Restrained editorial footer inside frame */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-amber-300/80">
            {String(current + 1).padStart(2, "0")} / {String(ABOUT_SLIDES.length).padStart(2, "0")} · Campus Archive
          </p>
          <p className="mt-0.5 truncate text-xs sm:text-sm font-medium text-white">
            {ABOUT_SLIDES[current].caption}
          </p>
        </div>

        {/* Clean thin progress rule bars (natural auto-advance) */}
        <div className="grid grid-cols-6 gap-1.5" aria-hidden="true">
          {ABOUT_SLIDES.map((slide, idx) => (
            <span
              key={slide.src}
              className={`block h-[2px] w-full rounded-full transition-colors duration-300 ${
                idx === current ? "bg-amber-400" : "bg-white/20"
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Loads CertificateNotification only after first interaction so Framer Motion
 * and extra status fetches stay completely out of the initial homepage bundle.
 */
export function DeferredCertificateNotification() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let activated = false;
    const events = ["pointermove", "pointerdown", "scroll", "keydown", "touchstart"];

    const cleanup = () => {
      for (const ev of events) window.removeEventListener(ev, activate);
    };
    const activate = () => {
      if (activated) return;
      activated = true;
      setReady(true);
      cleanup();
    };

    for (const ev of events) {
      window.addEventListener(ev, activate, { passive: true, once: true });
    }
    return cleanup;
  }, []);

  return ready ? <CertificateNotification /> : null;
}
