"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ChunkyImage from "./ChunkyImage";

const AUTO_ROLL_MS = 3400;
const VISIBLE_RADIUS = 3;

const DEFAULT_DIMS = {
  cardW: 484,
  cardH: 296,
  radiusX: 625,
  zClearance: 52,
  perspective: 1220,
  stepDeg: 48,
  stageH: 352,
  compact: false,
};

function computeDims(viewportWidth) {
  if (viewportWidth < 480) {
    const cardW = Math.min(308, Math.max(252, Math.round(viewportWidth * 0.77)));
    return {
      cardW,
      cardH: 256,
      radiusX: Math.round(cardW * 1.15),
      zClearance: 56,
      perspective: 840,
      stepDeg: 48,
      stageH: 306,
      compact: true,
    };
  }
  if (viewportWidth < 768) {
    const cardW = Math.min(378, Math.round(viewportWidth * 0.64));
    return {
      cardW,
      cardH: 274,
      radiusX: Math.round(cardW * 1.22),
      zClearance: 54,
      perspective: 980,
      stepDeg: 48,
      stageH: 326,
      compact: true,
    };
  }
  if (viewportWidth < 1120) {
    return {
      cardW: 422,
      cardH: 282,
      radiusX: 545,
      zClearance: 52,
      perspective: 1120,
      stepDeg: 48,
      stageH: 336,
      compact: false,
    };
  }
  return DEFAULT_DIMS;
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function shortestDelta(index, pos, count) {
  let d = mod(index - pos, count);
  if (d > count / 2) d -= count;
  return d;
}

function getBadgeInfo(item, kind) {
  if (kind === "workshop") {
    const rawLevel = String(item.level || "").trim();
    const fallbackType = String(item.type || "").split("·").pop().trim();
    const label = rawLevel || fallbackType || "Workshop";
    const isAdvanced = /advanced|expert/i.test(label);
    return {
      label: label.toUpperCase(),
      bg: isAdvanced
        ? "linear-gradient(135deg, rgba(190, 48, 72, 0.92), rgba(145, 28, 52, 0.92))"
        : "linear-gradient(135deg, rgba(59, 122, 198, 0.9), rgba(40, 86, 152, 0.9))",
      border: isAdvanced
        ? "rgba(255, 130, 148, 0.55)"
        : "rgba(147, 197, 253, 0.5)",
    };
  }

  const section = String(item.section || item.type || "Event").trim();
  const isMain = /main/i.test(section);
  const isOnline = /online/i.test(section);
  const isLit = /literature/i.test(section);
  return {
    label: section.toUpperCase(),
    bg: isMain
      ? "linear-gradient(135deg, rgba(217, 70, 20, 0.92), rgba(154, 42, 12, 0.92))"
      : isOnline
        ? "linear-gradient(135deg, rgba(109, 64, 214, 0.9), rgba(76, 42, 158, 0.9))"
        : isLit
          ? "linear-gradient(135deg, rgba(190, 48, 72, 0.9), rgba(136, 26, 52, 0.9))"
          : "linear-gradient(135deg, rgba(59, 122, 198, 0.9), rgba(40, 86, 152, 0.9))",
    border: isMain
      ? "rgba(255, 184, 77, 0.6)"
      : isOnline
        ? "rgba(196, 181, 253, 0.5)"
        : isLit
          ? "rgba(255, 130, 148, 0.5)"
          : "rgba(147, 197, 253, 0.5)",
  };
}

function getSecondaryMeta(item, kind) {
  if (kind === "workshop") {
    return item.price ? `${item.price}` : null;
  }
  if (item.prizePool && item.prizePool !== "TBA") {
    return `Prize ${item.prizePool}`;
  }
  return item.price || null;
}

/**
 * TileWheel3D — GPU-accelerated 3D Cylindrical Curved Tile Wheel
 *
 * - Auto-rolls clockwise smoothly, immediately freezing whenever the cursor rests on any tile
 * - Info popup (subtitle/description) reveals on hover (and stays accessible on touch-only devices)
 * - Supports left/right horizontal trackpad/mouse scroll, drag/swipe inertia, side-card click, and arrow keys
 * - Minimal zero-dependency DOM window (max 7 mounted tiles at a time)
 */
export default function TileWheel3D({
  items = [],
  hrefPrefix = "/workshop",
  kind = "workshop",
  ariaLabel = "3D tile carousel",
}) {
  const count = items.length;
  const [dims, setDims] = useState(DEFAULT_DIMS);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const posRef = useRef(0);
  const targetRef = useRef(0);
  const dimsRef = useRef(DEFAULT_DIMS);
  const activeIdxRef = useRef(0);
  const hoveredRef = useRef(false);
  const cardRefs = useRef(new Map());
  const glowRefs = useRef(new Map());
  const hintRefs = useRef(new Map());
  const rafRef = useRef(0);
  const lastFrameRef = useRef(0);
  const draggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartPosRef = useRef(0);
  const dragMovedRef = useRef(0);
  const lastPointerXRef = useRef(0);
  const lastPointerTimeRef = useRef(0);
  const velocityRef = useRef(0);
  const wheelTimerRef = useRef(null);
  const wheelAccumDxRef = useRef(0);
  const wheelStartSlotRef = useRef(null);

  // Sync responsive cylinder dimensions
  useEffect(() => {
    const sync = () => {
      const next = computeDims(window.innerWidth);
      dimsRef.current = next;
      setDims(next);
    };
    sync();
    window.addEventListener("resize", sync, { passive: true });
    return () => window.removeEventListener("resize", sync);
  }, []);

  // Respect prefers-reduced-motion
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  // Only auto-rotate when scrolled into view
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      const t = setTimeout(() => setIsInView(true), 0);
      return () => clearTimeout(t);
    }
    const io = new IntersectionObserver(
      ([entry]) => setIsInView(entry.isIntersecting),
      { threshold: 0.2 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const applyTransforms = useCallback(() => {
    if (count === 0) return;
    const dCfg = dimsRef.current;
    const pos = posRef.current;

    cardRefs.current.forEach((node, idx) => {
      if (!node) return;
      const d = shortestDelta(idx, pos, count);
      const absD = Math.abs(d);

      if (absD > VISIBLE_RADIUS + 0.65) {
        node.style.opacity = "0";
        node.style.pointerEvents = "none";
        node.style.visibility = "hidden";
        return;
      }

      const thetaDeg = d * dCfg.stepDeg;
      const rad = (thetaDeg * Math.PI) / 180;
      const x = Math.sin(rad) * dCfg.radiusX;
      const scale = Math.max(0.56, 1.02 - absD * 0.16);
      const opacity =
        absD <= 0.35
          ? 1
          : absD <= 1.25
            ? 1 - ((absD - 0.35) / 0.9) * 0.12
            : absD <= 2.25
              ? 0.88 - (absD - 1.25) * 0.5
              : Math.max(0, 0.38 - (absD - 2.25) * 0.24);
      const brightness = Math.max(0.32, 1 - absD * 0.22);
      // Smooth sine-mapped tilt hugs the convex cylindrical drum while keeping
      // side-card titles crisp and back-side cards faintly visible like glass.
      const rotateY = Math.sin(rad) * 40;
      const rotYRad = (rotateY * Math.PI) / 180;
      // Strict monotonic Z-layering prevents adjacent rotated cards from slicing.
      const edgeForwardZ = dCfg.cardW * 0.5 * scale * Math.abs(Math.sin(rotYRad));
      const maxEdgeZ = dCfg.cardW * 0.5 * Math.sin((40 * Math.PI) / 180);
      const extraDepth =
        absD <= 1
          ? absD * dCfg.zClearance
          : dCfg.zClearance + (absD - 1) * (maxEdgeZ * 1.45 + dCfg.zClearance);
      const z = -(edgeForwardZ + extraDepth);
      const yOffset = Math.min(10, absD * absD * 0.9);

      node.style.visibility = "visible";
      node.style.pointerEvents = absD <= 1.65 ? "auto" : "none";
      node.style.zIndex = String(Math.round(100 - absD * 22));
      node.style.opacity = opacity.toFixed(3);
      node.style.filter = `brightness(${brightness.toFixed(3)})`;
      node.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${yOffset.toFixed(1)}px, ${z.toFixed(1)}px) rotateY(${rotateY.toFixed(2)}deg) scale(${scale.toFixed(3)})`;

      const glowEl = glowRefs.current.get(idx);
      if (glowEl) {
        const focus = Math.max(0, 1 - absD * 1.45);
        glowEl.style.opacity = focus.toFixed(3);
      }

      const hintEl = hintRefs.current.get(idx);
      if (hintEl) {
        const reveal = Math.max(0, 1 - absD * 1.85);
        hintEl.style.opacity = reveal.toFixed(3);
      }
    });
  }, [count]);

  const stopAnimation = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    lastFrameRef.current = 0;
  }, []);

  const scheduleAnimation = useCallback(() => {
    if (rafRef.current) return;
    lastFrameRef.current = 0;

    const step = (now) => {
      if (draggingRef.current || count === 0) {
        rafRef.current = 0;
        lastFrameRef.current = 0;
        return;
      }

      const dt = lastFrameRef.current
        ? Math.min(0.05, (now - lastFrameRef.current) / 1000)
        : 0.016;
      lastFrameRef.current = now;

      const diff = targetRef.current - posRef.current;
      if (Math.abs(diff) < 0.0015) {
        posRef.current = targetRef.current;
        applyTransforms();
        rafRef.current = 0;
        lastFrameRef.current = 0;
        return;
      }

      const ease = 1 - Math.exp(-dt * 6.2);
      posRef.current += diff * ease;
      const snapped = mod(Math.round(posRef.current), count);
      if (snapped !== activeIdxRef.current) {
        activeIdxRef.current = snapped;
        setActiveIndex(snapped);
      }

      applyTransforms();
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  }, [applyTransforms, count]);

  const stepBy = useCallback(
    (delta) => {
      if (count === 0) return;
      targetRef.current = Math.round(targetRef.current) + delta;
      const snapped = mod(Math.round(targetRef.current), count);
      if (snapped !== activeIdxRef.current) {
        activeIdxRef.current = snapped;
        setActiveIndex(snapped);
      }
      scheduleAnimation();
    },
    [count, scheduleAnimation]
  );

  const goToIndex = useCallback(
    (idx) => {
      if (count === 0) return;
      const d = shortestDelta(idx, Math.round(targetRef.current), count);
      if (d === 0) return;
      stepBy(d);
    },
    [count, stepBy]
  );

  // Re-apply transforms whenever dimensions or mounted window of cards changes
  useEffect(() => {
    applyTransforms();
  }, [dims, activeIndex, applyTransforms]);

  // Clean up rAF on unmount
  useEffect(() => stopAnimation, [stopAnimation]);

  // Horizontal scroll / trackpad swipe / Shift+Wheel gesture spins the 3D wheel
  // while leaving normal vertical page scrolling completely unaffected.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || count <= 1) return;

    const onWheel = (e) => {
      const rawDx =
        e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY)
          ? e.deltaY
          : e.deltaX;
      const rawDy = e.shiftKey ? 0 : e.deltaY;

      if (Math.abs(rawDx) <= Math.abs(rawDy) || Math.abs(rawDx) < 1) {
        return;
      }

      e.preventDefault();
      stopAnimation();

      if (wheelStartSlotRef.current === null) {
        wheelStartSlotRef.current = Math.round(posRef.current);
        wheelAccumDxRef.current = 0;
      }

      const normScale =
        e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? dimsRef.current.cardW : 1;
      const dx = rawDx * normScale;
      wheelAccumDxRef.current += dx;

      const pxPerCard = Math.max(165, dimsRef.current.cardW * 0.45);
      posRef.current += dx / pxPerCard;
      targetRef.current = posRef.current;

      const snapped = mod(Math.round(posRef.current), count);
      if (snapped !== activeIdxRef.current) {
        activeIdxRef.current = snapped;
        setActiveIndex(snapped);
      }
      applyTransforms();

      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = setTimeout(() => {
        const startSlot = wheelStartSlotRef.current;
        const accumDx = wheelAccumDxRef.current;
        wheelStartSlotRef.current = null;
        wheelAccumDxRef.current = 0;
        wheelTimerRef.current = null;

        let targetSlot = Math.round(posRef.current);
        if (
          startSlot !== null &&
          targetSlot === startSlot &&
          Math.abs(accumDx) >= 18
        ) {
          targetSlot = startSlot + Math.sign(accumDx);
        }

        targetRef.current = targetSlot;
        const nextSnapped = mod(targetSlot, count);
        if (nextSnapped !== activeIdxRef.current) {
          activeIdxRef.current = nextSnapped;
          setActiveIndex(nextSnapped);
        }
        scheduleAnimation();
      }, 130);
    };

    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      stage.removeEventListener("wheel", onWheel);
      if (wheelTimerRef.current) {
        clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
    };
  }, [count, applyTransforms, stopAnimation, scheduleAnimation]);

  // Smooth clockwise auto-roll (right -> center -> left), frozen whenever a cursor is on any tile
  const autoRollActive = count > 1 && isInView && !isHovered && !reducedMotion;

  useEffect(() => {
    if (!autoRollActive) return;
    const id = setInterval(() => {
      const anyCardHovered = Boolean(
        rootRef.current?.querySelector("[data-wheel-card]:hover")
      );
      if (
        document.hidden ||
        draggingRef.current ||
        hoveredRef.current ||
        anyCardHovered
      ) {
        return;
      }
      stepBy(1);
    }, AUTO_ROLL_MS);
    return () => clearInterval(id);
  }, [autoRollActive, stepBy]);

  // Compute the small window of mounted cards (max 7 in DOM)
  const mountedIndices = useMemo(() => {
    if (count === 0) return [];
    const seen = new Set();
    const maxR = Math.min(VISIBLE_RADIUS, Math.floor(count / 2));
    for (let offset = -maxR; offset <= maxR; offset += 1) {
      seen.add(mod(activeIndex + offset, count));
    }
    if (count <= VISIBLE_RADIUS * 2 + 1) {
      for (let i = 0; i < count; i += 1) seen.add(i);
    }
    return Array.from(seen);
  }, [activeIndex, count]);

  // Synchronize hover lock only when pointer is physically over a tile card
  const syncCardHover = (e) => {
    if (e.pointerType === "touch") return;
    const overCard = Boolean(e.target?.closest?.("[data-wheel-card]"));
    if (overCard !== hoveredRef.current) {
      hoveredRef.current = overCard;
      setIsHovered(overCard);
    }
  };

  // Pointer drag / swipe handlers
  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    draggingRef.current = true;
    dragMovedRef.current = 0;
    dragStartXRef.current = e.clientX;
    dragStartPosRef.current = posRef.current;
    lastPointerXRef.current = e.clientX;
    lastPointerTimeRef.current = performance.now();
    velocityRef.current = 0;
    stopAnimation();
  };

  const handlePointerMove = (e) => {
    syncCardHover(e);
    if (!draggingRef.current || count === 0) return;
    const now = performance.now();
    const dxTotal = e.clientX - dragStartXRef.current;
    const dxStep = e.clientX - lastPointerXRef.current;
    const dtStep = Math.max(1, now - lastPointerTimeRef.current);

    dragMovedRef.current = Math.max(dragMovedRef.current, Math.abs(dxTotal));
    velocityRef.current = dxStep / dtStep;
    lastPointerXRef.current = e.clientX;
    lastPointerTimeRef.current = now;

    const pxPerCard = Math.max(150, dimsRef.current.cardW * 0.62);
    posRef.current = dragStartPosRef.current - dxTotal / pxPerCard;
    targetRef.current = posRef.current;

    const snapped = mod(Math.round(posRef.current), count);
    if (snapped !== activeIdxRef.current) {
      activeIdxRef.current = snapped;
      setActiveIndex(snapped);
    }
    applyTransforms();
  };

  const finishDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const momentumSlots = Math.max(-1.2, Math.min(1.2, -velocityRef.current * 0.9));
    targetRef.current = Math.round(posRef.current + momentumSlots);
    const snapped = mod(Math.round(targetRef.current), count);
    if (snapped !== activeIdxRef.current) {
      activeIdxRef.current = snapped;
      setActiveIndex(snapped);
    }
    scheduleAnimation();
  };

  const handleKeyDown = (e) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      stepBy(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepBy(-1);
    }
  };

  if (count === 0) return null;

  const activeItem = items[activeIndex];

  return (
    <div
      ref={rootRef}
      role="region"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerOver={syncCardHover}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch") {
          hoveredRef.current = false;
          setIsHovered(false);
        }
        finishDrag();
      }}
      className="relative w-full select-none outline-none focus-visible:ring-1 focus-visible:ring-amber-400/50 rounded-3xl"
    >
      {/* ── 3D Curved Cylindrical Wheel Stage ── */}
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className="relative w-full overflow-x-clip pt-3 pb-2 sm:pt-4 sm:pb-3 cursor-grab active:cursor-grabbing"
        style={{
          perspective: `${dims.perspective}px`,
          perspectiveOrigin: "50% 42%",
          touchAction: "pan-y",
        }}
      >
        {/* Ambient cylindrical drum halo behind the curved wheel (feathered edges) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{
            width: `min(100vw, ${Math.round(dims.radiusX * 2.5)}px)`,
            height: `${Math.round(dims.cardH * 0.96)}px`,
            borderRadius: "50% / 12%",
            background:
              "radial-gradient(ellipse 64% 58% at 50% 50%, rgba(255,150,55,0.12) 0%, rgba(22,26,38,0.42) 44%, rgba(8,6,5,0) 78%)",
            borderTop: "1px solid rgba(255, 224, 165, 0.16)",
            borderBottom: "1px solid rgba(255, 165, 70, 0.2)",
            WebkitMaskImage:
              "linear-gradient(90deg, transparent 0%, black 14%, black 86%, transparent 100%)",
            maskImage:
              "linear-gradient(90deg, transparent 0%, black 14%, black 86%, transparent 100%)",
          }}
        />

        {/* Soft bottom reflection glow under the active curved tile */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 bottom-1 -translate-x-1/2"
          style={{
            width: `${Math.round(dims.cardW * 0.92)}px`,
            height: "46px",
            background:
              "radial-gradient(ellipse at center, rgba(255, 175, 80, 0.28) 0%, rgba(255, 110, 20, 0.08) 48%, transparent 75%)",
            filter: "blur(10px)",
          }}
        />

        {/* 3D preserved stage */}
        <div
          className="relative mx-auto w-full"
          style={{
            height: `${dims.stageH}px`,
            transformStyle: "preserve-3d",
          }}
        >
          {mountedIndices.map((idx) => {
            const item = items[idx];
            const isCenter = idx === activeIndex;
            const badge = getBadgeInfo(item, kind);
            const secondaryMeta = getSecondaryMeta(item, kind);
            const targetHref = `${hrefPrefix}/${item.id}`;
            const dateText = item.eventDate || (kind === "workshop" ? "Online Workshop" : "Dhanak 2027");
            const sectionHint =
              kind === "workshop" && item.section
                ? item.section.split(",")[0].trim()
                : null;
            const popupText =
              item.subtitle ||
              "Click View to explore details, schedule, and registration.";

            return (
              <div
                key={item.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(idx, el);
                  else cardRefs.current.delete(idx);
                }}
                style={{
                  position: "absolute",
                  left: "50%",
                  top: "50%",
                  width: `${dims.cardW}px`,
                  height: `${dims.cardH}px`,
                  transformStyle: "preserve-3d",
                  willChange: "transform, opacity",
                  backfaceVisibility: "hidden",
                  visibility: "hidden",
                }}
              >
                <Link
                  href={targetHref}
                  data-wheel-card="true"
                  draggable={false}
                  tabIndex={isCenter ? 0 : -1}
                  aria-label={`${isCenter ? "View" : "Rotate to"} ${item.title}`}
                  onClick={(e) => {
                    if (dragMovedRef.current > 8) {
                      e.preventDefault();
                      return;
                    }
                    if (!isCenter) {
                      e.preventDefault();
                      goToIndex(idx);
                    }
                  }}
                  className="group relative block w-full h-full rounded-[22px] sm:rounded-[26px] overflow-hidden bg-[#0e0d0f] cursor-pointer"
                  style={{
                    border: "1px solid rgba(255, 255, 255, 0.16)",
                    boxShadow: "0 20px 52px rgba(0, 0, 0, 0.85)",
                  }}
                >
                  {/* Full-bleed curved display photography */}
                  {item.image && (
                    <ChunkyImage
                      src={item.image}
                      alt={item.title}
                      loading="lazy"
                      draggable={false}
                      targetWidth={750}
                      className="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-[1.04]"
                    />
                  )}

                  {/* Bottom scrim for crisp typography while keeping upper art bright */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060609]/95 via-[#08080c]/58 via-40% to-transparent group-hover:from-[#050507] group-hover:via-[#08080c]/75 transition-colors duration-300"
                  />

                  {/* Subtle curved-display lateral shading (gives convex cylindrical depth) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        "linear-gradient(90deg, rgba(255,255,255,0.08) 0%, rgba(0,0,0,0) 10%, rgba(0,0,0,0) 90%, rgba(255,255,255,0.07) 100%)",
                    }}
                  />

                  {/* Curved top glass highlight */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[1px]"
                    style={{
                      background:
                        "linear-gradient(90deg, transparent 8%, rgba(255,255,255,0.5) 50%, transparent 92%)",
                    }}
                  />

                  {/* Luminous golden-amber rim glow (blooms on active front tile) */}
                  <div
                    ref={(el) => {
                      if (el) glowRefs.current.set(idx, el);
                      else glowRefs.current.delete(idx);
                    }}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-[22px] sm:rounded-[26px]"
                    style={{
                      opacity: isCenter ? 1 : 0,
                      border: "1.5px solid rgba(255, 224, 158, 0.85)",
                      boxShadow:
                        "inset 0 -10px 26px rgba(255, 160, 60, 0.22), inset 0 0 18px rgba(255, 210, 140, 0.14), 0 0 30px rgba(255, 150, 50, 0.35)",
                    }}
                  />

                  {/* Card Content — Hover Popup Reveal + Expanded Bottom Row */}
                  <div className="relative z-10 flex flex-col justify-end h-full p-4 sm:p-5 text-left">
                    {/* Top row: Level/Section pill + optional category */}
                    <div className="flex items-center gap-2 mb-1.5 min-w-0">
                      <span
                        className="inline-flex items-center rounded-full px-2.5 sm:px-3 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md shrink-0 whitespace-nowrap"
                        style={{
                          background: badge.bg,
                          border: `1px solid ${badge.border}`,
                          boxShadow: "0 2px 10px rgba(0,0,0,0.45)",
                        }}
                      >
                        {badge.label}
                      </span>
                      {sectionHint && !dims.compact && (
                        <span
                          ref={(el) => {
                            if (el) hintRefs.current.set(idx, el);
                            else hintRefs.current.delete(idx);
                          }}
                          style={{ opacity: isCenter ? 1 : 0 }}
                          className="font-mono text-[10px] uppercase tracking-[0.14em] text-amber-200/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] truncate"
                        >
                          {sectionHint}
                        </span>
                      )}
                    </div>

                    {/* Wide stretched title — shows full name cleanly */}
                    <h3
                      className="font-extrabold text-white leading-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] line-clamp-2"
                      style={{
                        fontSize: dims.compact ? "1.1rem" : "clamp(1.22rem, 1.95vw, 1.5rem)",
                      }}
                    >
                      {item.title}
                    </h3>

                    {/* Hover Text Pop-up (collapsed until cursor hovers the tile; visible on touch-only devices for active card) */}
                    <div
                      className={`grid grid-rows-[0fr] opacity-0 transition-all duration-300 ease-out ${
                        isCenter
                          ? "touch-reveal group-hover:grid-rows-[1fr] group-hover:opacity-100"
                          : ""
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p className="pt-1.5 text-xs sm:text-[12.5px] text-white/88 leading-snug line-clamp-2 drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)]">
                          {popupText}
                        </p>
                      </div>
                    </div>

                    {/* Bottom Action Strip */}
                    <div className="mt-3 flex items-center justify-between gap-3 pt-2 border-t border-white/15">
                      <div className="flex items-center gap-2.5 min-w-0 text-[11px] sm:text-xs text-white/90">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300 shrink-0"
                            aria-hidden="true"
                          >
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                            <line x1="16" y1="2" x2="16" y2="6" />
                            <line x1="8" y1="2" x2="8" y2="6" />
                            <line x1="3" y1="10" x2="21" y2="10" />
                          </svg>
                          <span className="truncate font-medium">{dateText}</span>
                        </span>

                        {secondaryMeta && !dims.compact && (
                          <>
                            <span
                              aria-hidden="true"
                              className="h-3.5 w-px bg-white/30 shrink-0"
                            />
                            <span className="font-semibold text-amber-200 whitespace-nowrap shrink-0">
                              {secondaryMeta}
                            </span>
                          </>
                        )}
                      </div>

                      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-white/12 group-hover:border-amber-300 group-hover:bg-amber-400 group-hover:text-zinc-950 px-3.5 sm:px-4 py-1.5 text-[11px] sm:text-xs font-semibold tracking-wide text-white backdrop-blur-md transition-all duration-200 shrink-0">
                        <span>View</span>
                        <span aria-hidden="true">→</span>
                      </span>
                    </div>
                  </div>
                </Link>
              </div>
            );
          })}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        Showing {activeItem?.title} ({activeIndex + 1} of {count})
      </p>
    </div>
  );
}
